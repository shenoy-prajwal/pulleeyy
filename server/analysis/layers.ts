// Groups files into "layers". Code usually sits under a long shared prefix
// (src/main/java/com/acme/app/...), so we follow the path down while one directory holds most of
// the code, then split there. Files outside that prefix group by their first directory.

import type { Layer } from '../../shared/types.js';
import { isCode, langOf } from './files.js';

const NOISE = new Set(['src', 'main', 'java', 'kotlin', 'scala', 'groovy', 'test', 'tests', 'resources', 'source', 'sources', 'internal']);

function logicalDirs(path: string): string[] {
  const parts = path.split('/');
  parts.pop();
  return parts.filter((p) => !NOISE.has(p.toLowerCase()));
}

function pretty(seg: string): string {
  if (seg.startsWith('.')) return seg;
  return seg.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface LayerAssignment {
  layers: Layer[];
  layerOf: Map<string, string>;
}

export function assignLayers(paths: string[], maxLayers = 14): LayerAssignment {
  const dirs = new Map<string, string[]>();
  for (const p of paths) dirs.set(p, logicalDirs(p));
  const code = paths.filter((p) => isCode(langOf(p)));
  const weighted = (code.length >= 3 ? code : paths).map((p) => dirs.get(p)!);

  // Follow the dominant directory down.
  const prefix: string[] = [];
  let pool = weighted;
  while (true) {
    const counts = new Map<string, number>();
    for (const d of pool) if (d.length > prefix.length) counts.set(d[prefix.length], (counts.get(d[prefix.length]) || 0) + 1);
    const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
    if (!top || top[1] < pool.length * 0.7) break;
    const next = pool.filter((d) => d[prefix.length] === top[0]);
    // Stop before the split would leave a single directory with nothing beside it.
    const children = new Set(next.filter((d) => d.length > prefix.length + 1).map((d) => d[prefix.length + 1]));
    prefix.push(top[0]);
    pool = next;
    if (children.size === 0) break;
  }

  const under = (d: string[]) => prefix.every((s, i) => d[i] === s);
  const keyOf = (d: string[]): { key: string; inPrefix: boolean } => {
    if (prefix.length && under(d)) return { key: d[prefix.length] ?? prefix[prefix.length - 1], inPrefix: true };
    return { key: d[0] ?? '', inPrefix: false };
  };

  const counts = new Map<string, { n: number; inPrefix: boolean }>();
  const keys = new Map<string, string>();
  for (const [p, d] of dirs) {
    const { key, inPrefix } = keyOf(d);
    const k = `${inPrefix ? 'p' : 'o'}:${key}`;
    keys.set(p, k);
    const c = counts.get(k) || { n: 0, inPrefix };
    c.n++;
    counts.set(k, c);
  }
  // Keep the prefix's groups first, then the biggest others; fold the rest into "Other".
  const ranked = Array.from(counts.entries()).sort((a, b) => Number(b[1].inPrefix) - Number(a[1].inPrefix) || b[1].n - a[1].n || a[0].localeCompare(b[0]));
  const room = ranked.length > maxLayers ? maxLayers - 1 : maxLayers;
  const keep = new Set(ranked.slice(0, room).map((e) => e[0]));
  const layerOf = new Map<string, string>();
  for (const [p, k] of keys) {
    const name = k.slice(2);
    layerOf.set(p, keep.has(k) ? (name ? (k.startsWith('o:') && counts.get(`p:${name}`) ? `${name} (outside)` : name) : '(root)') : '(other)');
  }
  const order = new Map<string, number>();
  ranked.forEach(([k], i) => {
    const name = k.slice(2);
    const id = name ? (k.startsWith('o:') && counts.get(`p:${name}`) ? `${name} (outside)` : name) : '(root)';
    if (!order.has(id)) order.set(id, i);
  });
  const ids = Array.from(new Set(layerOf.values())).sort((a, b) => {
    const rank = (x: string) => (x === '(root)' ? 1 : x === '(other)' ? 2 : 0);
    return rank(a) - rank(b) || (order.get(a) ?? 0) - (order.get(b) ?? 0);
  });
  const layers = ids.map((id) => ({ id, label: id === '(root)' ? 'Root' : id === '(other)' ? 'Other' : pretty(id) }));
  return { layers, layerOf };
}
