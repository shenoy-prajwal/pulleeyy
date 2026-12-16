import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { AuthVia, Dashboard, ReviewJob, Risk, Session, Setup } from '../shared/types.js';
import { deviceFlowAvailable, envToken, ghToken, pollDeviceFlow, startDeviceFlow, tokenFor, verifyToken } from './auth.js';
import { config, env, migrateDataDir } from './config.js';
import { SAMPLE_OWNER, SAMPLE_USER, sampleDashboard, sampleRepoChoices, sampleReview, sampleSyncNow } from './demo.js';
import { listOwnerRepos, listOwners, openPrCounts } from './repos.js';
import { reviewJob } from './review.js';
import { cleanSetup, clearSetup, clearStoredToken, loadRiskState, loadSetup, saveSetup, saveStoredToken, setRiskState } from './store.js';
import { dashboard, resetSync, runSync, schedule } from './sync.js';
import { pruneOldSnapshots } from './snapshot.js';

const movedFrom = migrateDataDir();
const app = express();
app.disable('x-powered-by');

// The server can hold a GitHub token, so it only answers requests addressed to this machine
// (this stops DNS-rebinding pages from reading the API through a browser) ...
const allowedHosts = new Set(['localhost', '127.0.0.1', '[::1]', ...(env('ALLOWED_HOSTS') || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)]);
app.use((req: Request, res: Response, next: NextFunction) => {
  const host = (req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  if (!allowedHosts.has(host)) {
    res.status(403).json({ error: `Host "${host}" is not allowed. Add it to PULLEEYY_ALLOWED_HOSTS to serve it.` });
    return;
  }
  next();
});
// ... and every write must be JSON, which a cross-site form cannot send without a CORS preflight.
app.use((req: Request, res: Response, next: NextFunction) => {
  if ((req.method === 'POST' || req.method === 'PUT') && !req.is('application/json')) {
    res.status(415).json({ error: 'Send JSON.' });
    return;
  }
  next();
});
app.use(express.json({ limit: '64kb' }));

const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

function sampleSetup(): Setup {
  return { user: SAMPLE_USER, via: 'sample', repos: sampleRepoChoices().map((r) => r.name), discover: true, interval: '5m', window: 'week', related: true, summarize: true, connectedAt: Date.now() };
}

/** Applies the viewer's local resolve / reopen marks. */
async function withRiskState<T extends Dashboard | ReviewJob>(body: T): Promise<T> {
  const state = await loadRiskState();
  const mark = (r: Risk) => (state[r.id] === undefined ? r : { ...r, done: state[r.id] });
  if ('prs' in body) {
    return { ...body, prs: body.prs.map((p) => (p.riskItems ? { ...p, riskItems: p.riskItems.map((i) => (state[i.id] === undefined ? i : { ...i, done: state[i.id] })) } : p)) };
  }
  if (body.status !== 'ready') return body;
  const d = body.data;
  return { ...body, data: { ...d, risks: d.risks.map(mark), related: d.related.map((r) => ({ ...r, prs: r.prs.map((lp) => ({ ...lp, risks: lp.risks.map(mark) })) })) } };
}

async function currentSetup(): Promise<Setup | null> {
  const s = await loadSetup();
  if (s) return s;
  return config.forceDemo ? sampleSetup() : null;
}

const verified = new Map<string, { login: string | null; at: number }>();
async function loginFor(via: AuthVia | null | undefined): Promise<string | null> {
  if (via === 'sample') return SAMPLE_USER;
  const token = await tokenFor(via);
  if (!token) return null;
  const key = crypto.createHash('sha256').update(token).digest('hex');
  const hit = verified.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.login;
  const who = await verifyToken(token);
  const login = 'login' in who ? who.login : null;
  verified.set(key, { login, at: Date.now() });
  return login;
}

const send = (res: Response, status: number, error: string) => res.status(status).json({ error });

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/session', async (_req, res) => {
  const setup = await currentSetup();
  const login = setup ? await loginFor(setup.via) : null;
  const body: Session = {
    connected: !!login,
    user: login ? (setup!.via === 'sample' ? SAMPLE_USER : `@${login}`) : null,
    via: setup?.via ?? null,
    methods: { env: !!envToken(), gh: !!(await ghToken()), device: deviceFlowAvailable() },
    setup,
    forcedSample: config.forceDemo,
    dataDir: config.dataDir.startsWith(os.homedir()) ? `~${config.dataDir.slice(os.homedir().length)}` : config.dataDir,
  };
  res.json(body);
});

/** "Continue with GitHub": the server's GITHUB_TOKEN, else the GitHub CLI login. Or the sample data. */
app.post('/api/auth/connect', async (req, res) => {
  const method = (req.body as { method?: string })?.method;
  if (method === 'sample') {
    res.json({ user: SAMPLE_USER, via: 'sample' });
    return;
  }
  for (const via of ['env', 'gh'] as const) {
    const token = await tokenFor(via);
    if (!token) continue;
    const who = await verifyToken(token);
    if ('error' in who) {
      send(res, 401, `${via === 'env' ? 'GITHUB_TOKEN' : 'The GitHub CLI token'}: ${who.error}`);
      return;
    }
    res.json({ user: `@${who.login}`, via });
    return;
  }
  if (deviceFlowAvailable()) {
    res.json({ device: true });
    return;
  }
  send(res, 404, 'No GitHub login was found on this machine. Run `gh auth login` and try again, set GITHUB_TOKEN for the server, or use a personal access token.');
});

app.post('/api/auth/token', async (req, res) => {
  const token = String((req.body as { token?: string })?.token || '').trim();
  if (token.length < 8) return send(res, 400, 'Paste a token first.');
  const who = await verifyToken(token);
  if ('error' in who) return send(res, 401, who.error);
  await saveStoredToken(token, 'token');
  res.json({ user: `@${who.login}`, via: 'token' });
});

app.post('/api/auth/device/start', async (_req, res) => {
  try {
    res.json(await startDeviceFlow());
  } catch (e) {
    send(res, 400, (e as Error).message);
  }
});

app.post('/api/auth/device/poll', async (_req, res) => {
  const r = await pollDeviceFlow();
  res.json(r.status === 'done' ? { status: 'done', user: `@${r.login}`, via: 'device' } : r);
});

app.post('/api/auth/disconnect', async (_req, res) => {
  await clearSetup();
  await clearStoredToken();
  resetSync();
  schedule(null);
  res.json({ ok: true });
});

app.get('/api/owners', async (req, res) => {
  const via = String(req.query.via || '') as AuthVia;
  if (via === 'sample') {
    res.json([{ login: SAMPLE_OWNER, kind: 'org', name: 'Acme (sample data)', repos: sampleRepoChoices().length }]);
    return;
  }
  const token = await tokenFor(via);
  if (!token) return send(res, 401, 'Connect GitHub first.');
  try {
    res.json(await listOwners(token));
  } catch (e) {
    send(res, 502, (e as Error).message);
  }
});

app.get('/api/repos', async (req, res) => {
  const via = String(req.query.via || '') as AuthVia;
  const owner = String(req.query.owner || '');
  const kind = String(req.query.kind || 'org') as 'user' | 'org' | 'shared';
  const page = Math.max(1, Math.min(100, Number(req.query.page) || 1));
  if (via === 'sample') {
    res.json({ repos: sampleRepoChoices(), next: null, total: sampleRepoChoices().length });
    return;
  }
  if (!NAME_RE.test(owner) || !['user', 'org', 'shared'].includes(kind)) return send(res, 400, 'Expected ?owner=&kind=user|org|shared');
  const token = await tokenFor(via);
  if (!token) return send(res, 401, 'Connect GitHub first.');
  try {
    res.json(await listOwnerRepos(token, owner, kind, page));
  } catch (e) {
    send(res, 502, (e as Error).message);
  }
});

app.post('/api/open-prs', async (req, res) => {
  const { via, repos } = (req.body || {}) as { via?: AuthVia; repos?: unknown };
  if (!Array.isArray(repos) || repos.some((r) => typeof r !== 'string')) return send(res, 400, 'Expected { via, repos: string[] }');
  if (via === 'sample') {
    res.json(Object.fromEntries(sampleRepoChoices().map((r) => [r.name, r.openPrs])));
    return;
  }
  const token = await tokenFor(via);
  if (!token) return send(res, 401, 'Connect GitHub first.');
  res.json(await openPrCounts(token, repos as string[]).catch(() => ({})));
});

app.put('/api/setup', async (req, res) => {
  const setup = cleanSetup(req.body as Partial<Setup>);
  if (!setup) return send(res, 400, 'Expected { user, via, repos, discover, interval, window, related }.');
  if (!setup.repos.length) return send(res, 400, 'Pick at least one repository.');
  const login = await loginFor(setup.via);
  if (!login) return send(res, 401, 'That GitHub connection is no longer valid. Connect again.');
  setup.user = setup.via === 'sample' ? SAMPLE_USER : `@${login}`;
  await saveSetup(setup);
  schedule(setup);
  if (setup.via !== 'sample') void runSync(setup);
  res.json(setup);
});

app.get('/api/dashboard', async (_req, res) => {
  const setup = await currentSetup();
  if (!setup) return send(res, 409, 'Finish setup first.');
  if (setup.via === 'sample') {
    res.json(await withRiskState(sampleDashboard(setup)));
    return;
  }
  const d = dashboard(setup);
  if (!d.lastSync && !d.syncing && !d.errors.length) {
    void runSync(setup);
    d.syncing = true;
  }
  res.json(await withRiskState(d));
});

app.post('/api/sync', async (_req, res) => {
  const setup = await currentSetup();
  if (!setup) return send(res, 409, 'Finish setup first.');
  if (setup.via === 'sample') sampleSyncNow();
  else void runSync(setup);
  res.json({ ok: true });
});

app.get('/api/review/:owner/:repo/:number', async (req, res) => {
  const { owner, repo } = req.params;
  const number = Number(req.params.number);
  if (!NAME_RE.test(owner) || !NAME_RE.test(repo) || !Number.isInteger(number) || number <= 0) {
    res.status(400).json({ status: 'error', error: 'Expected /api/review/:owner/:repo/:number' });
    return;
  }
  const setup = await currentSetup();
  if (setup?.via === 'sample') {
    const data = owner === SAMPLE_OWNER ? sampleReview(repo, number) : null;
    if (data) res.json(await withRiskState({ status: 'ready', data } as ReviewJob));
    else res.status(404).json({ status: 'error', error: 'Sample mode only has the sample pull requests. Open Settings to connect GitHub.' });
    return;
  }
  const token = await tokenFor(setup?.via);
  if (!token) {
    res.json({ status: 'error', error: 'GitHub is not connected. Open Settings to connect.' });
    return;
  }
  res.json(await withRiskState(reviewJob(token, owner, repo, number, req.query.refresh === '1')));
});

/** Resolve or reopen a risk on this machine. */
app.post('/api/risks', async (req, res) => {
  const { id, done } = (req.body || {}) as { id?: unknown; done?: unknown };
  if (typeof id !== 'string' || !id || id.length > 200 || typeof done !== 'boolean') return send(res, 400, 'Expected { id, done }.');
  await setRiskState(id, done);
  res.json({ ok: true });
});

app.use('/api', (_req, res) => {
  send(res, 404, 'Not found');
});

// The built web app (npm run build), with client-side routes falling back to index.html.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = [path.resolve(here, '../../web'), path.resolve(process.cwd(), 'dist/web')].find((d) => fs.existsSync(path.join(d, 'index.html')));
if (webDir) {
  // Hashed build assets can be cached for good; everything else (index.html, the favicon)
  // must be revalidated so an upgrade shows up.
  const hashed = path.join(webDir, 'assets') + path.sep;
  app.use(express.static(webDir, {
    index: 'index.html',
    setHeaders: (res, file) => res.setHeader('Cache-Control', file.startsWith(hashed) ? 'public, max-age=31536000, immutable' : 'no-cache'),
  }));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(webDir, 'index.html'));
  });
}

app.listen(config.port, config.host, async () => {
  const where = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  console.log(`[pulleeyy] listening on ${where}${webDir ? '' : ' (API only: run `npm run build` for the UI, or use `npm run dev`)'}`);
  console.log(`[pulleeyy] data directory: ${config.dataDir}${movedFrom ? ` (moved from ${movedFrom})` : ''}`);
  if (config.forceDemo) console.log('[pulleeyy] PULLEEYY_DEMO is set: serving sample data');
  const pruned = await pruneOldSnapshots();
  if (pruned) console.log(`[pulleeyy] removed ${pruned} snapshot files from an older cache format`);
  const setup = await currentSetup();
  if (setup && setup.via !== 'sample') {
    schedule(setup);
    void runSync(setup);
  }
});
