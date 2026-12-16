// The base of a repository branch: its file list plus the raw imports and contracts of every code
// file. One snapshot per repository and branch, kept in memory and on disk. When the branch moves,
// the snapshot is brought forward from GitHub's compare API (only the changed files are fetched);
// a full tarball is downloaded only the first time, or when the history cannot be followed.

import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { rawFile, rest, tarball } from './github.js';
import { isCode, isIgnoredPath, langOf } from './analysis/files.js';
import { extractImports, type RawImports } from './analysis/imports.js';
import { type Contracts, emptyContracts, extractContracts, isContractFile } from './analysis/contracts.js';
import { readTarGz } from './tarball.js';

export interface Snapshot {
  v: 3;
  repo: string;
  ref: string;
  sha: string;
  /** Every file that is not ignored (vendored, binary, lockfile). */
  files: Array<{ path: string; size: number }>;
  imports: Record<string, RawImports>;
  contracts: Contracts;
  totalFiles: number;
  updatedAt: number;
}

export interface SnapshotEvents {
  tarballs: number;
  incremental: number;
}

/** Counters, for tests and the server log. */
export const snapshotStats: SnapshotEvents = { tarballs: 0, incremental: 0 };

const memory = new Map<string, Snapshot>();
const inflight = new Map<string, Promise<Snapshot>>();
const MAX_MEMORY = 12;
/** The compare API lists at most 300 files; at the cap the list may be incomplete. */
const COMPARE_FILE_CAP = 300;

const keyOf = (repo: string, ref: string) => `${repo.toLowerCase()}@${ref}`;
const dir = () => path.join(config.dataDir, 'snapshots');
const fileOf = (repo: string, ref: string) => path.join(dir(), `${repo.replace('/', '__')}@${encodeURIComponent(ref)}.json`);

function remember(snap: Snapshot) {
  const key = keyOf(snap.repo, snap.ref);
  memory.delete(key);
  memory.set(key, snap);
  while (memory.size > MAX_MEMORY) memory.delete(memory.keys().next().value as string);
}

async function readDisk(repo: string, ref: string): Promise<Snapshot | null> {
  try {
    const snap = JSON.parse(await fs.readFile(fileOf(repo, ref), 'utf8')) as Snapshot;
    return snap.v === 3 ? snap : null;
  } catch {
    return null;
  }
}

async function writeDisk(snap: Snapshot) {
  await fs.mkdir(dir(), { recursive: true });
  const file = fileOf(snap.repo, snap.ref);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(snap));
  await fs.rename(tmp, file);
}

/** Removes snapshot files from older versions (one per merge base), which are never read again. */
export async function pruneOldSnapshots(): Promise<number> {
  let n = 0;
  try {
    for (const f of await fs.readdir(dir())) {
      if (/__[0-9a-f]{40}\.json$/.test(f) || f.endsWith('.tmp')) {
        await fs.rm(path.join(dir(), f), { force: true });
        n++;
      }
    }
  } catch {
    /* no snapshot folder yet */
  }
  return n;
}

/** Whether the snapshot reads a file's text (code, go.mod and contract files). */
function wantsText(p: string): boolean {
  if (isIgnoredPath(p)) return false;
  const lang = langOf(p);
  return isCode(lang) || lang === 'gomod' || isContractFile(p);
}

/** Records what one file provides, replacing whatever it provided before. */
export function indexFile(snap: Pick<Snapshot, 'imports' | 'contracts'>, p: string, text: string | null) {
  dropFile(snap, p);
  if (text === null || isIgnoredPath(p)) return;
  const raw = extractImports(p, text);
  if (raw && (raw.specs.length || raw.pkg || raw.goModule)) snap.imports[p] = raw;
  try {
    extractContracts(p, text, snap.contracts);
  } catch {
    /* contracts are best effort */
  }
}

/** Forgets everything a file contributed to imports and contracts. */
export function dropFile(snap: Pick<Snapshot, 'imports' | 'contracts'>, p: string) {
  delete snap.imports[p];
  const c = snap.contracts;
  c.routes = c.routes.filter((r) => r.file !== p);
  delete c.refs[p];
  for (const [k, v] of Object.entries(c.schemas)) if (v === p) delete c.schemas[k];
  if (p === 'package.json' || p.endsWith('/package.json')) {
    const d = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    c.npm = c.npm.filter((x) => x.dir !== d);
  }
}

async function fromTarball(token: string, repo: string, ref: string, sha: string, progress: (d: string) => void): Promise<Snapshot> {
  const [owner, name] = repo.split('/');
  progress('Downloading a snapshot of the repository (first time only)');
  console.log(`[pulleeyy] downloading ${repo}@${ref} (${sha.slice(0, 7)})`);
  snapshotStats.tarballs++;
  const { body, size } = await tarball(token, owner, name, sha);
  const snap: Snapshot = { v: 3, repo, ref, sha, files: [], imports: {}, contracts: emptyContracts(), totalFiles: 0, updatedAt: Date.now() };
  const mb = (n: number) => (n / 1048576).toFixed(1);
  await readTarGz(body, {
    want(entry) {
      snap.totalFiles++;
      if (!isIgnoredPath(entry.path)) snap.files.push({ path: entry.path, size: entry.size });
      return entry.size <= config.maxFileBytes && wantsText(entry.path);
    },
    onFile(entry, data) {
      if (data.includes(0)) return;
      indexFile(snap, entry.path, data.toString('utf8'));
    },
    onProgress(bytes, entries) {
      progress(`Downloading a snapshot of the repository (first time only): ${mb(bytes)}${size ? ` of ${mb(size)}` : ''} MB, ${entries.toLocaleString()} files`);
    },
  });
  return snap;
}

interface CompareFile {
  filename: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  previous_filename?: string;
}

/** Brings a snapshot forward to `sha` by fetching only the files that changed, or returns null. */
export async function forward(token: string, old: Snapshot, sha: string, progress: (d: string) => void): Promise<Snapshot | null> {
  const [owner, name] = old.repo.split('/');
  let cmp: { status: string; files?: CompareFile[] };
  try {
    cmp = await rest(token, `/repos/${owner}/${name}/compare/${old.sha}...${sha}`);
  } catch {
    return null;
  }
  const files = cmp.files || [];
  if (cmp.status !== 'ahead' || files.length >= COMPARE_FILE_CAP) return null;
  progress(`Updating the cached snapshot: ${files.length} changed files since ${old.sha.slice(0, 7)}`);
  console.log(`[pulleeyy] updating ${old.repo}@${old.ref} ${old.sha.slice(0, 7)} -> ${sha.slice(0, 7)} (${files.length} files)`);
  const snap: Snapshot = JSON.parse(JSON.stringify(old));
  snap.sha = sha;
  snap.updatedAt = Date.now();
  const listed = new Map(snap.files.map((f) => [f.path, f]));
  const removePath = (p: string) => {
    if (listed.delete(p)) snap.totalFiles--;
    dropFile(snap, p);
  };
  const toFetch: string[] = [];
  for (const f of files) {
    if (f.status === 'removed') {
      removePath(f.filename);
      continue;
    }
    if (f.status === 'renamed' && f.previous_filename) removePath(f.previous_filename);
    if (!listed.has(f.filename)) {
      snap.totalFiles++;
      if (!isIgnoredPath(f.filename)) listed.set(f.filename, { path: f.filename, size: 0 });
    }
    if (wantsText(f.filename)) toFetch.push(f.filename);
    else dropFile(snap, f.filename);
  }
  let next = 0;
  let failed = false;
  await Promise.all(
    Array.from({ length: Math.min(8, toFetch.length) }, async () => {
      while (next < toFetch.length && !failed) {
        const p = toFetch[next++];
        try {
          const text = await rawFile(token, owner, name, p, sha);
          const entry = listed.get(p);
          if (entry && text !== null) entry.size = Buffer.byteLength(text);
          indexFile(snap, p, text);
        } catch {
          failed = true;
        }
      }
    }),
  );
  if (failed) return null;
  snap.files = Array.from(listed.values());
  snapshotStats.incremental++;
  return snap;
}

/**
 * The snapshot of `repo` at `ref`, brought to `sha`. Served from memory or disk when it is already
 * there; otherwise updated in place, or downloaded once. Concurrent callers share one fetch.
 */
export function getBase(token: string, repo: string, ref: string, sha: string, progress: (d: string) => void = () => undefined): Promise<Snapshot> {
  const key = keyOf(repo, ref);
  const hot = memory.get(key);
  if (hot && hot.sha === sha) return Promise.resolve(hot);
  const running = inflight.get(key);
  if (running) return running.then((s) => (s.sha === sha ? s : getBase(token, repo, ref, sha, progress)));
  const job = (async () => {
    let base = hot || (await readDisk(repo, ref));
    if (base && base.sha === sha) {
      remember(base);
      return base;
    }
    let snap = base ? await forward(token, base, sha, progress) : null;
    base = null;
    if (!snap) snap = await fromTarball(token, repo, ref, sha, progress);
    await writeDisk(snap);
    remember(snap);
    return snap;
  })();
  inflight.set(key, job);
  job.finally(() => inflight.delete(key)).catch(() => undefined);
  return job;
}

/** A snapshot already in memory for `repo` at `ref`, at whatever commit it is. */
export function cachedBase(repo: string, ref: string): Snapshot | null {
  return memory.get(keyOf(repo, ref)) || null;
}
