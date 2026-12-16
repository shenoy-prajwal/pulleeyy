// Local persistence under DATA_DIR: the onboarding setup, and a token entered in the UI.

import fs from 'node:fs/promises';
import path from 'node:path';
import type { AuthVia, IntervalId, Setup, WindowId } from '../shared/types.js';
import { config } from './config.js';

export const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const INTERVALS: IntervalId[] = ['1m', '5m', '15m', 'manual'];
const WINDOWS: WindowId[] = ['today', 'week', 'lastWeek', 'month', 'lastMonth', 'all'];
const VIAS: AuthVia[] = ['env', 'gh', 'token', 'device', 'sample'];

const setupFile = () => path.join(config.dataDir, 'setup.json');
const credFile = () => path.join(config.dataDir, 'credentials.json');

export function cleanSetup(raw: Partial<Setup> | null | undefined): Setup | null {
  if (!raw || typeof raw !== 'object') return null;
  const repos = Array.isArray(raw.repos) ? Array.from(new Set(raw.repos.filter((r) => typeof r === 'string' && REPO_RE.test(r)))) : [];
  const via = VIAS.includes(raw.via as AuthVia) ? (raw.via as AuthVia) : null;
  if (!via || typeof raw.user !== 'string' || !raw.user) return null;
  return {
    user: raw.user.slice(0, 100),
    via,
    repos,
    discover: raw.discover !== false,
    interval: INTERVALS.includes(raw.interval as IntervalId) ? (raw.interval as IntervalId) : '5m',
    window: WINDOWS.includes(raw.window as WindowId) ? (raw.window as WindowId) : 'week',
    related: raw.related !== false,
    summarize: raw.summarize !== false,
    connectedAt: typeof raw.connectedAt === 'number' ? raw.connectedAt : Date.now(),
  };
}

export async function loadSetup(): Promise<Setup | null> {
  try {
    return cleanSetup(JSON.parse(await fs.readFile(setupFile(), 'utf8')));
  } catch {
    return null;
  }
}

export async function saveSetup(setup: Setup): Promise<void> {
  await fs.mkdir(config.dataDir, { recursive: true });
  await fs.writeFile(setupFile(), JSON.stringify(setup, null, 2));
}

export async function clearSetup(): Promise<void> {
  await fs.rm(setupFile(), { force: true });
}

/** A token pasted in the UI (or from the device flow). Kept on this machine only, readable by its owner. */
export async function loadStoredToken(): Promise<{ token: string; via: 'token' | 'device' } | null> {
  try {
    const raw = JSON.parse(await fs.readFile(credFile(), 'utf8'));
    if (typeof raw.token === 'string' && raw.token && (raw.via === 'token' || raw.via === 'device')) return { token: raw.token, via: raw.via };
  } catch {
    /* none stored */
  }
  return null;
}

export async function saveStoredToken(token: string, via: 'token' | 'device'): Promise<void> {
  await fs.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
  await fs.writeFile(credFile(), JSON.stringify({ token, via }), { mode: 0o600 });
  await fs.chmod(credFile(), 0o600).catch(() => undefined);
}

export async function clearStoredToken(): Promise<void> {
  await fs.rm(credFile(), { force: true });
}

// Resolve / reopen marks on review risks. Pulleeyy never writes to GitHub, so these stay on this machine.
const riskFile = () => path.join(config.dataDir, 'risk-state.json');
let riskCache: Record<string, boolean> | null = null;

export async function loadRiskState(): Promise<Record<string, boolean>> {
  if (riskCache) return riskCache;
  try {
    riskCache = JSON.parse(await fs.readFile(riskFile(), 'utf8')) as Record<string, boolean>;
  } catch {
    riskCache = {};
  }
  return riskCache;
}

export async function setRiskState(id: string, done: boolean): Promise<void> {
  const state = await loadRiskState();
  state[id] = done;
  await fs.mkdir(config.dataDir, { recursive: true });
  await fs.writeFile(riskFile(), JSON.stringify(state));
}
