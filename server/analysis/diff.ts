// Parses GitHub's unified patches and splits the changed lines by the symbol that encloses them.

import type { ChangeKind, DiffLine, SymbolChange } from '../../shared/types.js';
import { baseName } from './files.js';
import { type Decl, nameFromLine, ownerMap } from './symbols.js';

export interface PatchLine {
  t: 'add' | 'del' | 'ctx';
  s: string;
  o: number | null;
  n: number | null;
}

export interface Hunk {
  oStart: number;
  nStart: number;
  heading: string;
  lines: PatchLine[];
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let cur: Hunk | null = null;
  let o = 0;
  let n = 0;
  for (const raw of patch.split('\n')) {
    const h = HUNK_RE.exec(raw);
    if (h) {
      o = Number(h[1]);
      n = Number(h[3]);
      cur = { oStart: o, nStart: n, heading: h[5] || '', lines: [] };
      hunks.push(cur);
      continue;
    }
    if (!cur || raw.startsWith('\\')) continue;
    const c = raw[0];
    const s = raw.slice(1);
    if (c === '+') cur.lines.push({ t: 'add', s, o: null, n: n++ });
    else if (c === '-') cur.lines.push({ t: 'del', s, o: o++, n: null });
    else if (c === ' ' || raw === '') cur.lines.push({ t: 'ctx', s, o: o++, n: n++ });
  }
  return hunks;
}

const IMPORT_LINE = /^\s*(import\b|package\b|from\s+\S+\s+import\b|using\s+[\w.]+;|#include\b|require\b|const\s+\w+\s*=\s*require\(|use\s+[\w:]+)/;
const MAX_LINES_PER_SYMBOL = 600;
const CONTEXT = 3;

interface Bucket {
  key: string;
  name: string;
  type: string;
  add: number;
  del: number;
  lines: DiffLine[];
  order: number;
}

export interface SymbolizeInput {
  path: string;
  lang: string;
  status: ChangeKind;
  hunks: Hunk[];
  head: { decls: Decl[]; lines: number } | null;
  base: { decls: Decl[]; lines: number } | null;
}

export function symbolize(input: SymbolizeInput): SymbolChange[] {
  const { hunks, head, base, status, lang, path } = input;
  const headOwner = head ? ownerMap(head.decls, head.lines) : null;
  const baseOwner = base ? ownerMap(base.decls, base.lines) : null;
  const hasDecls = !!(head?.decls.length || base?.decls.length);
  const fileLabel = baseName(path);

  type Key = { key: string; name: string; type: string };
  const keyFor = (l: PatchLine, hunk: Hunk): Key => {
    let d: Decl | undefined;
    if (l.t !== 'del' && l.n !== null && headOwner && head) {
      const i = headOwner[l.n];
      if (i >= 0) d = head.decls[i];
    }
    if (!d && l.t !== 'add' && l.o !== null && baseOwner && base) {
      const i = baseOwner[l.o];
      if (i >= 0) d = base.decls[i];
    }
    if (d) return { key: d.qname, name: d.name, type: d.type };
    if (IMPORT_LINE.test(l.s)) return { key: '(imports)', name: 'imports', type: 'imports' };
    if (!hasDecls && hunk.heading) {
      const guess = nameFromLine(lang, hunk.heading);
      if (guess) return { key: guess.name, name: guess.name, type: guess.type };
    }
    return hasDecls ? { key: '(top level)', name: 'top level', type: 'file' } : { key: '(file)', name: fileLabel, type: 'file' };
  };

  const buckets = new Map<string, Bucket>();
  let order = 0;
  for (const hunk of hunks) {
    // Assign every line a key, then cut the hunk into runs of the same key.
    const keyed = hunk.lines.map((l) => ({ l, k: keyFor(l, hunk) }));
    let i = 0;
    while (i < keyed.length) {
      const k = keyed[i].k;
      let j = i;
      while (j < keyed.length && keyed[j].k.key === k.key) j++;
      const run = keyed.slice(i, j).map((x) => x.l);
      i = j;
      const first = run.findIndex((l) => l.t !== 'ctx');
      if (first < 0) continue;
      let last = run.length - 1;
      while (run[last].t === 'ctx') last--;
      const from = Math.max(0, first - CONTEXT);
      const to = Math.min(run.length - 1, last + CONTEXT);
      const seg = run.slice(from, to + 1);
      let b = buckets.get(k.key);
      if (!b) {
        b = { key: k.key, name: k.name, type: k.type, add: 0, del: 0, lines: [], order: order++ };
        buckets.set(k.key, b);
      }
      const o0 = seg.find((l) => l.o !== null)?.o ?? hunk.oStart;
      const n0 = seg.find((l) => l.n !== null)?.n ?? hunk.nStart;
      const oc = seg.filter((l) => l.t !== 'add').length;
      const nc = seg.filter((l) => l.t !== 'del').length;
      b.lines.push({ t: 'meta', s: `@@ -${o0},${oc} +${n0},${nc} @@ ${k.type === 'file' ? '' : k.key}`.trimEnd() });
      for (const l of seg) {
        if (l.t === 'add') b.add++;
        if (l.t === 'del') b.del++;
        b.lines.push({ t: l.t, s: l.s });
      }
    }
  }

  const headNames = new Set(head?.decls.map((d) => d.qname) || []);
  const baseNames = new Set(base?.decls.map((d) => d.qname) || []);
  return Array.from(buckets.values())
    .sort((a, b) => a.order - b.order)
    .map((b) => {
      let kind: ChangeKind = 'M';
      if (status === 'A') kind = 'A';
      else if (status === 'D') kind = 'D';
      else if (b.type !== 'file' && b.type !== 'imports' && head && base) {
        if (headNames.has(b.key) && !baseNames.has(b.key)) kind = 'A';
        else if (!headNames.has(b.key) && baseNames.has(b.key)) kind = 'D';
      }
      let lines = b.lines;
      if (lines.length > MAX_LINES_PER_SYMBOL) {
        const more = lines.length - MAX_LINES_PER_SYMBOL;
        lines = [...lines.slice(0, MAX_LINES_PER_SYMBOL), { t: 'meta', s: `… ${more} more lines in this symbol` }];
      }
      return { name: b.name, qname: b.key, kind, type: b.type, add: b.add, del: b.del, lines };
    });
}
