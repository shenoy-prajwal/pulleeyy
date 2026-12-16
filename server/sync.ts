// Background sync of the dashboard: open PRs in the watched repositories, the cached base of each
// repository's default branch (downloaded once, then brought forward as commits land), and, when
// cross-service discovery is on, the contract links between them and how far each PR reaches.

import type { Dashboard, Link, PrSummary, Setup } from '../shared/types.js';
import { tokenFor } from './auth.js';
import { restPaged } from './github.js';
import { defaultBranches, listPrs } from './prs.js';
import { getBase, type Snapshot } from './snapshot.js';
import { type RawImports, resolveImports } from './analysis/imports.js';
import { dependentsOf, linkRepos, relatedFor, type RepoIndex } from './analysis/contracts.js';

export interface RepoInfo {
  repo: string;
  branch: string;
  sha: string;
  snap: Snapshot;
  paths: Set<string>;
  imports: Map<string, RawImports>;
  deps: Map<string, string[]>;
}

const state = {
  prs: [] as PrSummary[],
  lastSync: null as number | null,
  syncing: false,
  step: null as string | null,
  errors: [] as string[],
  links: [] as Link[],
  repoInfo: new Map<string, RepoInfo>(),
  files: new Map<string, string[]>(),
  user: '',
  repos: [] as string[],
};

let timer: NodeJS.Timeout | null = null;

export function dashboard(setup: Setup): Dashboard {
  const watched = new Set(setup.repos.map((r) => r.toLowerCase()));
  return {
    sample: false,
    user: setup.user,
    repos: setup.repos,
    prs: state.prs.filter((p) => watched.has(`${p.owner}/${p.repo}`.toLowerCase())),
    syncing: state.syncing,
    syncStep: state.step,
    lastSync: state.lastSync,
    errors: state.errors,
    links: state.links.length,
  };
}

export const getLinks = () => state.links;

/** Pull requests known from the last sync that link to `repo#number`. */
export function incomingLinks(repo: string, number: number): Array<{ repo: string; number: number }> {
  const r = repo.toLowerCase();
  return state.prs
    .filter((p) => p.linked.some((l) => l.repo.toLowerCase() === r && l.number === number))
    .map((p) => ({ repo: `${p.owner}/${p.repo}`, number: p.number }));
}
export const getRepoInfo = (repo: string) => state.repoInfo.get(repo.toLowerCase());

export async function loadRepoInfo(token: string, repo: string, branch: string, sha: string, progress: (d: string) => void): Promise<RepoInfo> {
  const hit = state.repoInfo.get(repo.toLowerCase());
  if (hit && hit.sha === sha && hit.branch === branch) return hit;
  const snap = await getBase(token, repo, branch, sha, progress);
  if (hit && hit.snap === snap) return hit;
  const paths = new Set(snap.files.map((f) => f.path));
  const imports = new Map(Object.entries(snap.imports));
  const info: RepoInfo = { repo, branch, sha, snap, paths, imports, deps: resolveImports(imports, paths) };
  state.repoInfo.set(repo.toLowerCase(), info);
  // Bound memory: keep the graphs of at most 16 repositories.
  while (state.repoInfo.size > 16) state.repoInfo.delete(state.repoInfo.keys().next().value as string);
  return info;
}

function computeReach(pr: PrSummary): PrSummary['reach'] {
  const repo = `${pr.owner}/${pr.repo}`;
  const files = state.files.get(`${pr.id}@${pr.headSha}`);
  if (!files) return null;
  const changed = new Set(files);
  const info = getRepoInfo(repo);
  const reach = info ? dependentsOf(info.deps, changed) : new Set<string>();
  return relatedFor(repo, changed, reach, state.links).map((r) => ({ repo: r.repo, down: r.dirs.down, up: r.dirs.up }));
}

async function mapLimit<T>(items: T[], limit: number, fn: (t: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  }));
}

export async function runSync(setup: Setup): Promise<void> {
  if (state.syncing) return;
  state.syncing = true;
  state.errors = [];
  try {
    const token = await tokenFor(setup.via);
    if (!token) throw new Error('No GitHub token is available for this connection. Open Settings and connect again.');
    state.step = 'Listing pull requests';
    const { prs, errors } = await listPrs(token, setup.repos);
    state.errors.push(...errors);
    // Keep reach already known for unchanged heads while the rest is recomputed.
    const prevReach = new Map(state.prs.map((p) => [`${p.id}@${p.headSha}`, p.reach]));
    state.prs = prs.map((p) => ({ ...p, reach: prevReach.get(`${p.id}@${p.headSha}`) ?? null }));

    // Bases: every watched repository with open PRs (all of them when discovering links), two at a
    // time. Each is downloaded once and afterwards only brought forward when its branch moves.
    const withPrs = new Set(state.prs.map((p) => `${p.owner}/${p.repo}`.toLowerCase()));
    const baseRepos = setup.repos.filter((r) => setup.discover || withPrs.has(r.toLowerCase()));
    if (baseRepos.length) {
      const heads = await defaultBranches(token, baseRepos);
      let n = 0;
      await mapLimit(baseRepos, 2, async (repo) => {
        const head = heads.get(repo);
        if (!head) {
          state.errors.push(`Could not read the default branch of ${repo}.`);
          return;
        }
        const label = () => `Reading ${repo} (${n} of ${baseRepos.length} bases ready)`;
        state.step = label();
        try {
          await loadRepoInfo(token, repo, head.branch, head.sha, (d) => {
            state.step = `${label()}: ${d}`;
          });
        } catch (e) {
          state.errors.push(`${repo}: ${(e as Error).message}`);
        }
        n++;
      });
    }

    if (setup.discover && setup.repos.length) {
      state.step = 'Mapping cross-service links';
      const indexes: RepoIndex[] = setup.repos
        .map((r) => getRepoInfo(r))
        .filter((i): i is RepoInfo => !!i)
        .map((i) => ({ repo: i.repo, paths: i.paths, imports: i.snap.imports, contracts: i.snap.contracts }));
      state.links = linkRepos(indexes);

      let done = 0;
      const todo = state.prs.filter((p) => !state.files.has(`${p.id}@${p.headSha}`));
      await mapLimit(todo, 6, async (p) => {
        try {
          const files = await restPaged<{ filename: string; previous_filename?: string }>(token, `/repos/${p.owner}/${p.repo}/pulls/${p.number}/files`, 30);
          state.files.set(`${p.id}@${p.headSha}`, files.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename])));
        } catch (e) {
          state.errors.push(`${p.id}: ${(e as Error).message}`);
        }
        state.step = `Checking reach (${++done} of ${todo.length})`;
      });
      state.prs = state.prs.map((p) => ({ ...p, reach: computeReach(p) }));
    } else {
      state.links = [];
    }
    state.lastSync = Date.now();
  } catch (e) {
    state.errors.push((e as Error).message);
  } finally {
    state.syncing = false;
    state.step = null;
    state.errors = Array.from(new Set(state.errors)).slice(0, 20);
  }
}

const MS = { '1m': 60_000, '5m': 300_000, '15m': 900_000 } as const;

export function schedule(setup: Setup | null): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (!setup || setup.via === 'sample' || setup.interval === 'manual') return;
  timer = setInterval(() => void runSync(setup), MS[setup.interval]);
}

export function resetSync(): void {
  state.prs = [];
  state.links = [];
  state.lastSync = null;
  state.errors = [];
  state.files.clear();
}
