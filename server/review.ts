// Builds the review payload for one pull request: the component graph at the PR's merge base,
// overlaid with what the PR changes down to the symbols inside each file, plus the other services
// it reaches through contracts and the companion PRs it links to.

import crypto from 'node:crypto';
import type { ChangeKind, FileChange, LinkedPr, Related, RelatedGraph, ReviewData, ReviewJob, Risk } from '../shared/types.js';
import { config } from './config.js';
import { graphql, rawFile, rest, restPaged } from './github.js';
import { buildGraph } from './graph.js';
import { PR_FIELDS, type GqlPr, defaultBranches, toSummary } from './prs.js';
import { getBase } from './snapshot.js';
import { getLinks, getRepoInfo, incomingLinks, loadRepoInfo } from './sync.js';
import { isIgnoredPath, langOf } from './analysis/files.js';
import { extractImports, resolveImports, type RawImports } from './analysis/imports.js';
import { dependentsOf, extractPrRefs, relatedFor } from './analysis/contracts.js';
import { type Decl, ownerMap, parseDecls } from './analysis/symbols.js';
import { isAgent, summarizeComment } from './analysis/risks.js';
import { parsePatch, symbolize } from './analysis/diff.js';

interface ApiFile {
  filename: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  additions: number;
  deletions: number;
  patch?: string;
  previous_filename?: string;
}

type DetailPr = GqlPr & { body: string; headRefOid: string; baseRefOid: string; headRepository: { nameWithOwner: string } | null; baseRef: { target: { oid: string } } | null };

const DETAIL = `
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      ${PR_FIELDS}
      body baseRefOid
      headRepository { nameWithOwner }
      baseRef { target { oid } }
    }
  }
}`;

async function mapLimit<T>(items: T[], limit: number, fn: (t: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

const kindOf = (f: ApiFile): ChangeKind => (f.status === 'added' || f.status === 'copied' ? 'A' : f.status === 'removed' ? 'D' : 'M');

function changeOf(f: ApiFile, prUrl: string, symbols: FileChange['symbols']): FileChange {
  return {
    status: kindOf(f),
    add: f.additions,
    del: f.deletions,
    previousPath: f.previous_filename,
    renamed: f.status === 'renamed' || undefined,
    noPatch: !f.patch || undefined,
    symbols,
    url: prUrl ? `${prUrl}/files#diff-${crypto.createHash('sha256').update(f.filename).digest('hex')}` : undefined,
  };
}

const THREADS = `
query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          isResolved path line originalLine diffSide
          comments(first: 1) { totalCount nodes { id body url author { login __typename } } }
        }
      }
    }
  }
}`;

type Locate = (path: string, line: number | null, side: string) => string | null;

/** Review threads, each summarised to one risk pinned to its file and (when known) symbol. */
async function loadRisks(token: string, owner: string, name: string, number: number, locate: Locate | null): Promise<Risk[]> {
  const out: Risk[] = [];
  let after: string | null = null;
  type Page = { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: Array<{ isResolved: boolean; path: string; line: number | null; originalLine: number | null; diffSide: string; comments: { totalCount: number; nodes: Array<{ id: string; body: string; url: string; author: { login: string; __typename: string } | null }> } }> } } | null } | null };
  for (let page = 0; page < 3; page++) {
    const res: Awaited<ReturnType<typeof graphql<Page>>> | null = await graphql<Page>(token, THREADS, { owner, name, number, after }).catch(() => null);
    type Threads = NonNullable<NonNullable<Page['repository']>['pullRequest']>['reviewThreads'];
    const threads: Threads | undefined = res?.data?.repository?.pullRequest?.reviewThreads;
    if (!threads) break;
    for (const t of threads.nodes) {
      const c = t.comments.nodes[0];
      if (!c) continue;
      const login = c.author?.login || 'ghost';
      const { sev, cat, summary } = summarizeComment(c.body);
      out.push({
        id: c.id,
        comp: t.path,
        sym: locate ? locate(t.path, t.line ?? t.originalLine, t.diffSide) : null,
        by: isAgent(login, c.author?.__typename) ? 'agent' : 'human',
        who: login,
        sev,
        cat,
        summary,
        text: c.body.length > 4000 ? `${c.body.slice(0, 4000)}\u2026` : c.body,
        done: t.isResolved,
        url: c.url,
        replies: Math.max(0, t.comments.totalCount - 1),
      });
    }
    if (!threads.pageInfo.hasNextPage) break;
    after = threads.pageInfo.endCursor;
  }
  return out;
}

/** A linked PR with its changes; its symbols come from the @@ headings since its file text is not read. */
async function loadLinkedPr(token: string, repoFull: string, number: number): Promise<LinkedPr | null> {
  const [owner, name] = repoFull.split('/');
  const d = await graphql<{ repository: { pullRequest: DetailPr | null } | null }>(token, DETAIL, { owner, name, number }).catch(() => null);
  const pr = d?.data?.repository?.pullRequest;
  if (!pr) return null;
  const s = toSummary(pr);
  const files = await restPaged<ApiFile>(token, `/repos/${owner}/${name}/pulls/${number}/files`, 10).catch(() => [] as ApiFile[]);
  const changes: Record<string, FileChange> = {};
  for (const f of files) {
    const symbols = f.patch ? symbolize({ path: f.filename, lang: langOf(f.filename), status: kindOf(f), hunks: parsePatch(f.patch), head: null, base: null }) : [];
    changes[f.filename] = changeOf(f, pr.url, symbols);
  }
  const risks = await loadRisks(token, owner, name, number, null);
  return { id: s.id, owner: s.owner, repo: s.repo, number: s.number, title: s.title, url: s.url, author: s.author, branch: s.branch, status: s.status, additions: s.additions, deletions: s.deletions, updatedAt: s.updatedAt, changes, risks };
}

export async function buildReview(token: string, owner: string, repo: string, number: number, step: (step: string, detail?: string) => void): Promise<ReviewData> {
  const warnings: string[] = [];
  step('Loading the pull request');
  const detail = await graphql<{ repository: { pullRequest: DetailPr | null } | null }>(token, DETAIL, { owner, name: repo, number });
  const gpr = detail.data?.repository?.pullRequest;
  if (!gpr) throw new Error(detail.errors[0] || `Pull request ${owner}/${repo}#${number} was not found, or your token cannot see it.`);
  const summary = toSummary(gpr);

  step('Listing changed files', `${gpr.changedFiles} files`);
  const files = await restPaged<ApiFile>(token, `/repos/${owner}/${repo}/pulls/${number}/files`, 30, 'the changed files');
  if (gpr.changedFiles > files.length) warnings.push(`GitHub lists only the first ${files.length} of ${gpr.changedFiles} changed files.`);

  step('Finding the merge base');
  let mergeBase = gpr.baseRefOid;
  try {
    const cmp = await rest<{ merge_base_commit: { sha: string } }>(token, `/repos/${owner}/${repo}/compare/${gpr.baseRefOid}...${gpr.headRefOid}?per_page=1`, 'the base comparison');
    mergeBase = cmp.merge_base_commit.sha;
  } catch (e) {
    warnings.push(`Could not compute the merge base, so the base branch tip is used instead (${(e as Error).message}).`);
  }

  // Old-side files whose text we need, to find the symbols that deleted lines belonged to. Patch line
  // numbers refer to the merge base, so these few files are read there.
  const basePathOf = (f: ApiFile) => (f.status === 'renamed' && f.previous_filename ? f.previous_filename : f.filename);
  const needBase = new Set(files.filter((f) => f.status !== 'added' && f.status !== 'copied' && f.patch).map(basePathOf));
  const baseTexts = new Map<string, string>();

  // The globe's tree and imports come from the base branch's cached snapshot, shared by every PR
  // that targets it: downloaded once, then only brought forward when new commits land.
  const baseTip = gpr.baseRef?.target.oid || gpr.baseRefOid;
  step('Loading the base', `${gpr.baseRefName} @ ${baseTip.slice(0, 7)}`);
  const snap = await getBase(token, `${owner}/${repo}`, gpr.baseRefName, baseTip, (d) => step('Loading the base', d));

  const withPatch = files.filter((f) => f.status !== 'removed' && f.patch && !isIgnoredPath(f.filename));
  const headTargets = withPatch.slice(0, 400);
  if (withPatch.length > headTargets.length) warnings.push('Symbol detail is limited to the first 400 changed files.');
  let done = 0;
  const headTexts = new Map<string, string>();
  await mapLimit(headTargets, 8, async (f) => {
    const t = await rawFile(token, owner, repo, f.filename, gpr.headRefOid).catch(() => null);
    if (t !== null) headTexts.set(f.filename, t);
    step('Reading changed files', `${++done} of ${headTargets.length}`);
  });
  const missingBase = Array.from(needBase).filter((p) => !baseTexts.has(p) && !isIgnoredPath(p)).slice(0, 400);
  done = 0;
  await mapLimit(missingBase, 8, async (p) => {
    const t = await rawFile(token, owner, repo, p, mergeBase).catch(() => null);
    if (t !== null) baseTexts.set(p, t);
    step('Reading base versions', `${++done} of ${missingBase.length}`);
  });

  step('Mapping components and symbols');
  // Nodes: the base tree minus renamed-away paths, plus every changed file (added, or normally hidden).
  const renamedAway = new Set(files.filter((f) => f.status === 'renamed' && f.previous_filename).map((f) => f.previous_filename!));
  const nodePaths = new Set<string>();
  for (const f of snap.files) if (!renamedAway.has(f.path)) nodePaths.add(f.path);
  for (const f of files) nodePaths.add(f.filename);

  // Imports: the head version for changed files, the base version for the rest.
  const imports = new Map<string, RawImports>();
  for (const [p, raw] of Object.entries(snap.imports)) if (!renamedAway.has(p)) imports.set(p, raw);
  for (const f of files) {
    if (f.status === 'removed') continue;
    if (f.status === 'renamed' && f.previous_filename && snap.imports[f.previous_filename]) imports.set(f.filename, snap.imports[f.previous_filename]);
    const text = headTexts.get(f.filename);
    if (text !== undefined) {
      const raw = extractImports(f.filename, text);
      if (raw) imports.set(f.filename, raw);
      else imports.delete(f.filename);
    }
  }
  const deps = resolveImports(imports, nodePaths);
  const changedPaths = new Set(files.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename])));
  const { nodes, layers, totalFiles } = buildGraph(nodePaths, imports, new Set(files.map((f) => f.filename)), config.maxNodes, deps);
  if (totalFiles > nodes.length) warnings.push(`This repository has ${totalFiles.toLocaleString()} files; the globe shows ${nodes.length.toLocaleString()}, including every changed file and its direct neighbours.`);

  const changes: Record<string, FileChange> = {};
  const declsOf = new Map<string, { head: { decls: Decl[]; lines: number } | null; base: { decls: Decl[]; lines: number } | null }>();
  for (const f of files) {
    const lang = langOf(f.filename);
    const headText = headTexts.get(f.filename);
    const baseText = baseTexts.get(basePathOf(f));
    const head = headText !== undefined ? { decls: parseDecls(lang, headText), lines: headText.split('\n').length } : null;
    const base = baseText !== undefined ? { decls: parseDecls(langOf(basePathOf(f)), baseText), lines: baseText.split('\n').length } : null;
    declsOf.set(f.filename, { head, base });
    const symbols = f.patch ? symbolize({ path: f.filename, lang, status: kindOf(f), hunks: parsePatch(f.patch), head, base }) : [];
    changes[f.filename] = changeOf(f, gpr.url, symbols);
  }

  step('Reading review comments');
  const owners = new Map<string, Int32Array>();
  const locate: Locate = (path, line, side) => {
    const d = declsOf.get(path);
    const which = side === 'LEFT' ? d?.base : d?.head;
    if (!which || line === null) return null;
    const key = `${path}|${side}`;
    let o = owners.get(key);
    if (!o) {
      o = ownerMap(which.decls, which.lines);
      owners.set(key, o);
    }
    const i = o[line] ?? -1;
    return i >= 0 ? which.decls[i].qname : null;
  };
  const risks = await loadRisks(token, owner, repo, number, locate);

  // Other services this PR reaches through contracts, and the companion PRs it links to (both ways).
  const repoName = `${owner}/${repo}`;
  const rel: Related[] = relatedFor(repoName, changedPaths, dependentsOf(deps, changedPaths), getLinks());
  const refs = new Map<string, { repo: string; number: number }>();
  for (const r of [...extractPrRefs(gpr.body || '', repoName, config.webHost), ...incomingLinks(repoName, number)]) refs.set(`${r.repo.toLowerCase()}#${r.number}`, r);
  if (refs.size) {
    step('Loading linked pull requests', `${refs.size}`);
    const linked = (await Promise.all(Array.from(refs.values()).slice(0, 8).map((r) => loadLinkedPr(token, r.repo, r.number)))).filter((x): x is LinkedPr => !!x);
    for (const lp of linked) {
      const full = `${lp.owner}/${lp.repo}`;
      let entry = rel.find((r) => r.repo.toLowerCase() === full.toLowerCase());
      if (!entry) {
        entry = { repo: full, dirs: { down: false, up: false, linked: false }, hits: [], prs: [] };
        rel.push(entry);
      }
      entry.dirs.linked = true;
      entry.prs.push(lp);
    }
  }
  const related: RelatedGraph[] = [];
  if (rel.length) {
    step('Loading related services');
    const missing = rel.map((r) => r.repo).filter((r) => !getRepoInfo(r));
    const none = new Map<string, { branch: string; sha: string }>();
    const heads = missing.length ? await defaultBranches(token, missing).catch(() => none) : none;
    for (const r of rel) {
      let info = getRepoInfo(r.repo);
      const head = heads.get(r.repo);
      if (!info && head) info = await loadRepoInfo(token, r.repo, head.branch, head.sha, (d) => step(`Loading ${r.repo}`, d)).catch(() => undefined);
      if (!info) {
        related.push({ ...r, nodes: [], totalFiles: 0 });
        continue;
      }
      const hits = new Set(r.hits.map((h) => h.comp));
      const lpPaths = new Set(r.prs.flatMap((lp) => Object.keys(lp.changes)));
      const keep = new Set([...hits, ...lpPaths, ...(r.dirs.down ? dependentsOf(info.deps, hits) : [])]);
      const paths = new Set([...info.paths, ...lpPaths]);
      const g = buildGraph(paths, info.imports, keep, 400, lpPaths.size ? resolveImports(info.imports, paths) : info.deps);
      related.push({ ...r, nodes: g.nodes, totalFiles: g.totalFiles });
    }
  }

  return {
    pr: { ...summary, linked: Array.from(refs.values()), headSha: gpr.headRefOid, baseSha: mergeBase, body: gpr.body || '' },
    snapshot: { ref: gpr.baseRefName, sha: snap.sha, sample: false, totalFiles, shownFiles: nodes.length },
    layers,
    nodes,
    changes,
    related,
    risks,
    warnings,
  };
}

// ---------------- jobs ----------------

interface Job {
  state: ReviewJob;
  at: number;
}

const jobs = new Map<string, Job>();

export function reviewJob(token: string, owner: string, repo: string, number: number, refresh: boolean): ReviewJob {
  const key = `${owner}/${repo}#${number}`.toLowerCase();
  const existing = jobs.get(key);
  const stale = existing && existing.state.status !== 'pending' && (refresh || existing.state.status === 'error' || Date.now() - existing.at > 10 * 60 * 1000);
  if (existing && !stale) return existing.state;

  const job: Job = { state: { status: 'pending', step: 'Starting' }, at: Date.now() };
  jobs.set(key, job);
  buildReview(token, owner, repo, number, (step, detail) => {
    job.state = { status: 'pending', step, detail };
  })
    .then((data) => {
      job.state = { status: 'ready', data };
      job.at = Date.now();
    })
    .catch((e: Error) => {
      console.error(`[pulleeyy] review ${key} failed:`, e);
      job.state = { status: 'error', error: e.message || String(e) };
      job.at = Date.now();
    });
  while (jobs.size > 30) jobs.delete(jobs.keys().next().value as string);
  return job.state;
}
