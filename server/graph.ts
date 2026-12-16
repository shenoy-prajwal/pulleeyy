// Turns a snapshot (plus overrides) into the node list the globe draws.

import type { GraphNode, Layer } from '../shared/types.js';
import { baseName, isCode, isTestPath, langOf } from './analysis/files.js';
import { resolveImports, type RawImports } from './analysis/imports.js';
import { assignLayers } from './analysis/layers.js';

export function shortNames(ids: string[]): Map<string, string> {
  const stem = (p: string) => {
    const b = baseName(p);
    if (/^(index|__init__|mod|main)\.[a-z]+$/i.test(b) && p.includes('/')) {
      const parts = p.split('/');
      return `${parts[parts.length - 2]}/${b.replace(/\.[^.]+$/, '')}`;
    }
    return b.includes('.') && !b.startsWith('.') ? b.replace(/\.[^.]+$/, '') : b;
  };
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(stem(id), (counts.get(stem(id)) || 0) + 1);
  const out = new Map<string, string>();
  for (const id of ids) {
    let n = stem(id);
    if ((counts.get(n) || 0) > 1) {
      const parts = id.split('/');
      n = parts.length > 1 ? `${parts[parts.length - 2]}/${baseName(id)}` : baseName(id);
    }
    out.set(id, n);
  }
  const seen = new Map<string, number>();
  for (const n of out.values()) seen.set(n, (seen.get(n) || 0) + 1);
  for (const [id, n] of out) if ((seen.get(n) || 0) > 1) out.set(id, id);
  return out;
}

export interface BuiltGraph {
  nodes: GraphNode[];
  layers: Layer[];
  deps: Map<string, string[]>;
  totalFiles: number;
}

/**
 * Builds globe nodes from a set of paths and their imports. When there are more than `cap`
 * paths, keeps `mustKeep`, their direct neighbours, then code files, then the rest.
 */
export function buildGraph(paths: Set<string>, imports: Map<string, RawImports>, mustKeep: Set<string>, cap: number, deps = resolveImports(imports, paths)): BuiltGraph {
  let kept = Array.from(paths);
  const totalFiles = kept.length;
  if (kept.length > cap) {
    const keep = new Set<string>(Array.from(mustKeep).filter((p) => paths.has(p)));
    const core = new Set(keep);
    for (const [p, ds] of deps) {
      if (core.has(p)) ds.forEach((d) => keep.add(d));
      if (ds.some((d) => core.has(d))) keep.add(p);
    }
    const rest = kept.filter((p) => !keep.has(p)).sort((a, b) => Number(isCode(langOf(b))) - Number(isCode(langOf(a))) || a.localeCompare(b));
    for (const p of rest) {
      if (keep.size >= cap) break;
      keep.add(p);
    }
    kept = Array.from(keep);
  }
  kept.sort();
  const keptSet = new Set(kept);
  const { layers, layerOf } = assignLayers(kept);
  const names = shortNames(kept);
  const nodes: GraphNode[] = kept.map((p) => ({
    id: p,
    name: names.get(p) || p,
    layer: layerOf.get(p) || '(root)',
    lang: langOf(p),
    test: isTestPath(p),
    deps: (deps.get(p) || []).filter((d) => keptSet.has(d)),
  }));
  return { nodes, layers, deps, totalFiles };
}
