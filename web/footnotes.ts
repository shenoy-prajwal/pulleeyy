// Footnotes from a PR description: each bullet becomes a numbered note, linked to the components
// and symbols it names. Backticked names always count; bare words count when they look like code
// (CamelCase, a path, snake_case) or name something the PR changed, so prose words do not match.

import type { FileChange, GraphNode } from '../shared/types';

export interface Footnote {
  n: number;
  text: string;
  comps: string[];
  syms: string[];
}

const BULLET = /^\s*(?:[-*+•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
export const sup = (n: number) => String(n).split('').map((d) => SUP[Number(d)]).join('');

/** Markdown to plain text, leaving code spans (and the underscores in names) untouched. */
function strip(md: string): string {
  return md
    .split(/(`[^`]*`)/)
    .map((part) =>
      part.startsWith('`')
        ? part.slice(1, -1)
        : part
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replace(/(\*{1,3}|~~)([^*~]+)\1/g, '$2')
            .replace(/(^|[^\w])_{1,2}([^_]+)_{1,2}(?=[^\w]|$)/g, '$1$2'),
    )
    .join('')
    .trim();
}

const looksLikeCode = (w: string) => /[a-z][A-Z]|^[A-Z][a-z]+[A-Z]|[/_.]|\d/.test(w) && w.length >= 3;

export function footnotesFor(body: string, nodes: GraphNode[], changes: Record<string, FileChange>): { intro: string; notes: Footnote[] } {
  const text = (body || '').replace(/<!--[\s\S]*?-->/g, '').replace(/```[\s\S]*?```/g, '');
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim());
  const intro = strip(lines.filter((l) => !BULLET.test(l) && !/^\s*#/.test(l)).join(' ')).slice(0, 220);
  const bullets = lines.filter((l) => BULLET.test(l)).map((l) => l.replace(BULLET, ''));

  // Names to look for: components by short name and file stem; symbols of the changed files.
  const comps = new Map<string, string[]>();
  const addComp = (name: string, id: string) => {
    if (!name) return;
    const l = comps.get(name) || [];
    if (!l.includes(id)) l.push(id);
    comps.set(name, l);
  };
  for (const n of nodes) {
    addComp(n.name, n.id);
    const stem = n.id.slice(n.id.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    if (stem !== n.name) addComp(stem, n.id);
    addComp(n.id, n.id);
  }
  const syms = new Map<string, Array<{ owner: string; qname: string }>>();
  for (const [path, c] of Object.entries(changes)) {
    for (const s of c.symbols) {
      if (s.type === 'imports' || s.type === 'file') continue;
      for (const name of new Set([s.name, s.qname])) {
        const l = syms.get(name) || [];
        l.push({ owner: path, qname: s.qname });
        syms.set(name, l);
      }
    }
  }

  const notes = bullets.map((b, i) => {
    const found = { comps: [] as string[], syms: [] as string[] };
    const addC = (ids: string[]) => {
      const changed = ids.filter((id) => changes[id]);
      for (const id of (changed.length ? changed : ids).slice(0, 3)) if (!found.comps.includes(id)) found.comps.push(id);
    };
    const consider = (token: string, quoted: boolean) => {
      const parts = new Set([token, ...token.split(/[.#:()]+/).filter(Boolean)]);
      for (const p of parts) {
        const cs = comps.get(p);
        const ss = syms.get(p);
        const changedHit = !!(cs?.some((id) => changes[id]) || ss);
        if (!quoted && !looksLikeCode(p) && !changedHit) continue;
        if (!quoted && !changedHit && p.length < 4) continue;
        if (cs) addC(cs);
        if (ss) for (const s of ss) {
          if (!found.syms.includes(s.qname)) found.syms.push(s.qname);
          addC([s.owner]);
        }
      }
    };
    for (const m of b.matchAll(/`([^`]+)`/g)) consider(m[1].trim(), true);
    for (const m of b.replace(/`[^`]*`/g, ' ').matchAll(/[A-Za-z_][\w./-]*[\w]/g)) consider(m[0], false);
    return { n: i + 1, text: strip(b), comps: found.comps, syms: found.syms };
  });
  return { intro, notes };
}
