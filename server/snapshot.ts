// A repository at one commit: its file list plus the raw imports of every code file.
// Built from GitHub's tarball once per commit and cached on disk.

import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { tarball } from './github.js';
import { isCode, isIgnoredPath, langOf } from './analysis/files.js';
import { extractImports, type RawImports } from './analysis/imports.js';
import { type Contracts, emptyContracts, extractContracts, isContractFile } from './analysis/contracts.js';
import { readTarGz } from './tarball.js';

export interface Snapshot {
  v: 2;
  sha: string;
  /** Every file that is not ignored (vendored, binary, lockfile). */
  files: Array<{ path: string; size: number }>;
  imports: Record<string, RawImports>;
  contracts: Contracts;
  totalFiles: number;
}

const memory = new Map<string, Snapshot>();

function cacheFile(owner: string, repo: string, sha: string) {
  return path.join(config.dataDir, 'snapshots', `${owner}__${repo}__${sha}.json`);
}

/** A snapshot already in memory, without fetching. */
export function cachedSnapshot(owner: string, repo: string, sha: string): Snapshot | null {
  return memory.get(`${owner}/${repo}@${sha}`) || null;
}

export async function loadSnapshot(
  token: string,
  owner: string,
  repo: string,
  sha: string,
  wantText: Set<string>,
  progress: (detail: string) => void,
): Promise<{ snap: Snapshot; texts: Map<string, string>; fromCache: boolean }> {
  const key = `${owner}/${repo}@${sha}`;
  const texts = new Map<string, string>();
  const hot = memory.get(key);
  if (hot) return { snap: hot, texts, fromCache: true };
  const file = cacheFile(owner, repo, sha);
  try {
    const snap = JSON.parse(await fs.readFile(file, 'utf8')) as Snapshot;
    if (snap.v === 2 && snap.sha === sha) {
      remember(key, snap);
      return { snap, texts, fromCache: true };
    }
  } catch {
    /* not cached yet */
  }

  progress('Requesting snapshot');
  const { body, size } = await tarball(token, owner, repo, sha);
  const snap: Snapshot = { v: 2, sha, files: [], imports: {}, contracts: emptyContracts(), totalFiles: 0 };
  const mb = (n: number) => (n / 1048576).toFixed(1);
  await readTarGz(body, {
    want(entry) {
      snap.totalFiles++;
      const ignored = isIgnoredPath(entry.path);
      if (!ignored) snap.files.push({ path: entry.path, size: entry.size });
      if (entry.size > config.maxFileBytes) return false;
      if (wantText.has(entry.path)) return true;
      if (ignored) return false;
      const lang = langOf(entry.path);
      return isCode(lang) || lang === 'gomod' || isContractFile(entry.path);
    },
    onFile(entry, data) {
      if (data.includes(0)) return;
      const text = data.toString('utf8');
      if (wantText.has(entry.path)) texts.set(entry.path, text);
      if (isIgnoredPath(entry.path)) return;
      const raw = extractImports(entry.path, text);
      if (raw && (raw.specs.length || raw.pkg || raw.goModule)) snap.imports[entry.path] = raw;
      try {
        extractContracts(entry.path, text, snap.contracts);
      } catch {
        /* contracts are best effort */
      }
    },
    onProgress(bytes, entries) {
      progress(`${mb(bytes)}${size ? ` of ${mb(size)}` : ''} MB, ${entries.toLocaleString()} files`);
    },
  });

  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(snap));
  remember(key, snap);
  return { snap, texts, fromCache: false };
}

function remember(key: string, snap: Snapshot) {
  memory.set(key, snap);
  while (memory.size > 24) memory.delete(memory.keys().next().value as string);
}
