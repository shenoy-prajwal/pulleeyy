// The review page: the PR's repository as a globe of components, the changed components and
// their symbol-level change sets, and globes for related services and linked pull requests.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { FileChange, GraphNode, LinkedPr, PrSummary, RelatedGraph, ReviewData, ReviewJob, Risk, SymbolChange } from '../shared/types';
import { api } from './api';
import { Globe, type GEdge, type GNode, type GSat, type Scene } from './Globe';
import { ADDED, CROSS, LINKED, RAMP, REMOVED, SEV, SEV_RANK, UPSTREAM, bucket, riskBadge, type Background, type Theme } from './theme';
import { faceFront, mainRot, relRot, resetRotation } from './rotation';
import { footnotesFor, sup } from './footnotes';
import { ARROW, DOT, MINUS, fmtAgo, plural } from './util';

const STATUS_LABEL: Record<PrSummary['status'], string> = { needs: 'Needs review', changes: 'Changes requested', approved: 'Approved', draft: 'Draft' };
const CI_LABEL: Record<PrSummary['ci'], string> = { pass: 'passing', fail: 'failing', pending: 'running', none: 'no checks' };

type Focus = 'all' | 'impact' | 'changed';
type Sel = { repo: string | null; id: string } | null;

const changeColor = (c: { status: string; add: number; del: number }) => (c.status === 'A' ? ADDED : c.status === 'D' ? REMOVED : RAMP[bucket(c.add + c.del, 1)]);
const symColor = (h: SymbolChange) => (h.kind === 'A' ? ADDED : h.kind === 'D' ? REMOVED : RAMP[bucket(h.add + h.del, 4)]);
const kindWord = (k: string) => (k === 'A' ? 'Added' : k === 'D' ? 'Removed' : 'Modified');

function dependentsOf(nodes: GraphNode[], ids: Set<string>): Set<string> {
  const usedBy = new Map<string, string[]>();
  for (const n of nodes) for (const d of n.deps) usedBy.set(d, [...(usedBy.get(d) || []), n.id]);
  const out = new Set<string>();
  const queue = Array.from(ids);
  while (queue.length) {
    const id = queue.shift()!;
    for (const u of usedBy.get(id) || []) if (!out.has(u) && !ids.has(u)) {
      out.add(u);
      queue.push(u);
    }
  }
  return out;
}

function listNames(ids: string[], nameOf: (id: string) => string, max = 12): string {
  if (!ids.length) return 'Nothing';
  const names = ids.slice(0, max).map(nameOf);
  return names.join(', ') + (ids.length > max ? `, and ${ids.length - max} more` : '');
}

interface Props {
  owner: string;
  repo: string;
  number: number;
  theme: Theme;
  bg: Background;
  relatedDefault: boolean;
  summarize: boolean;
  trailLabel: string | null;
  onBack: () => void;
  onBackPr: () => void;
  onOpenLinked: (lp: LinkedPr) => void;
}

export function Review(props: Props) {
  const { owner, repo, number } = props;
  const [job, setJob] = useState<ReviewJob>({ status: 'pending', step: 'Starting' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    let timer = 0;
    setJob({ status: 'pending', step: 'Starting' });
    const poll = async (refresh: boolean) => {
      try {
        const j = await api.review(owner, repo, number, refresh);
        if (!live) return;
        setJob(j);
        if (j.status === 'pending') timer = window.setTimeout(() => poll(false), 900);
      } catch (e) {
        if (live) setJob({ status: 'error', error: (e as Error).message });
      }
    };
    poll(attempt > 0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [owner, repo, number, attempt]);

  const backRow = (
    <div className="row" style={{ gap: 8 }}>
      <button className="btn" style={{ padding: '0 16px 0 12px' }} onClick={props.onBack}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3 5 8l5 5" /></svg>
        <span>All pull requests</span>
      </button>
      {props.trailLabel && (
        <button className="btn" style={{ padding: '0 16px 0 12px', borderColor: 'var(--accent)', background: 'var(--selBg)' }} onClick={props.onBackPr}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3 5 8l5 5" /></svg>
          <span>{props.trailLabel}</span>
        </button>
      )}
    </div>
  );

  if (job.status !== 'ready') {
    return (
      <div className="review">
        <div className="col" style={{ gap: 14 }}>
          {backRow}
          <h1>{owner}/{repo} #{number}</h1>
        </div>
        <div className="card">
          {job.status === 'pending' ? (
            <div className="progress" role="status" aria-live="polite">
              <div className="row" style={{ gap: 12, alignItems: 'center' }}>
                <span className="spinner" />
                <span style={{ fontSize: 15, fontWeight: 600 }}>{job.step}&hellip;</span>
              </div>
              {job.detail && <div className="note">{job.detail}</div>}
              <div className="note">The first review of a repository downloads a snapshot of it; later reviews reuse the cache.</div>
            </div>
          ) : (
            <div className="progress">
              <div className="error" role="alert" style={{ fontSize: 14 }}>{job.error}</div>
              <div><button className="btn" onClick={() => setAttempt((a) => a + 1)}>Try again</button></div>
            </div>
          )}
        </div>
      </div>
    );
  }
  return <ReviewReady {...props} data={job.data} backRow={backRow} onRefresh={() => setAttempt((a) => a + 1)} />;
}

function ReviewReady({ data, theme: T, bg: G, relatedDefault, summarize, onOpenLinked, backRow, onRefresh }: Props & { data: ReviewData; backRow: React.ReactElement; onRefresh: () => void }) {
  const [focus, setFocus] = useState<Focus>('all');
  const [zoom, setZoom] = useState(1);
  const [sel, setSel] = useState<Sel>(null);
  const [selSym, setSelSym] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [auto, setAuto] = useState(true);
  const [showRelated, setShowRelated] = useState(relatedDefault);
  const [relHidden, setRelHidden] = useState<Set<string>>(new Set());
  const [badges, setBadges] = useState(true);
  const [riskDone, setRiskDone] = useState<Record<string, boolean>>({});
  const [openRisk, setOpenRisk] = useState<string | null>(null);
  const [fnActive, setFnActive] = useState<number | null>(null);
  const [showDesc, setShowDesc] = useState(false);
  const showBadges = badges && summarize;
  const mark = useCallback((r: Risk): Risk => (riskDone[r.id] === undefined ? r : { ...r, done: riskDone[r.id] }), [riskDone]);
  const toggleRisk = (r: Risk) => {
    setRiskDone((m) => ({ ...m, [r.id]: !r.done }));
    void api.risk(r.id, !r.done).catch(() => undefined);
  };
  const prRisks = useMemo(() => data.risks.map(mark), [data.risks, mark]);
  const riskIdx = useMemo(() => {
    const m = new Map<string, Risk[]>();
    for (const r of prRisks) m.set(r.comp, [...(m.get(r.comp) || []), r]);
    return m;
  }, [prRisks]);
  const badgeFor = (items: Risk[] | undefined) => (showBadges ? riskBadge(items) : null);

  useEffect(() => {
    resetRotation();
    mainRot.auto = true;
    setAuto(true);
  }, [data]);
  useEffect(() => {
    mainRot.auto = auto;
  }, [auto]);

  const pr = data.pr;
  const ch = data.changes;
  const repoFull = `${pr.owner}/${pr.repo}`;
  const short = (full: string) => (full.split('/')[0].toLowerCase() === pr.owner.toLowerCase() ? full.split('/')[1] : full);
  const mode = zoom < 0.75 ? 'layers' : zoom >= 1.7 ? 'symbols' : 'components';
  const modeLabel = mode === 'layers' ? 'Layers' : mode === 'symbols' ? 'Symbols' : 'Components';

  const model = useMemo(() => {
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    const usedBy = new Map<string, string[]>();
    for (const n of data.nodes) for (const d of n.deps) usedBy.set(d, [...(usedBy.get(d) || []), n.id]);
    const impacted = new Set(data.nodes.filter((n) => !ch[n.id] && n.deps.some((d) => ch[d])).map((n) => n.id));
    const provider = new Map<string, string[]>();
    const consumer = new Map<string, string[]>();
    for (const r of data.related) {
      const nameIn = new Map(r.nodes.map((n) => [n.id, n.name]));
      for (const h of r.hits) {
        const label = `${short(r.repo)} ${nameIn.get(h.comp) || h.comp} (${h.via})`;
        if (r.dirs.down) provider.set(h.from, [...(provider.get(h.from) || []), label]);
        if (r.dirs.up) consumer.set(h.from, [...(consumer.get(h.from) || []), label]);
      }
    }
    const layerIdx = new Map(data.layers.map((l, i) => [l.id, i]));
    const layerLabel = new Map(data.layers.map((l) => [l.id, l.label]));
    return { byId, usedBy, impacted, provider, consumer, layerIdx, layerLabel };
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const { byId, usedBy, impacted, provider, consumer, layerIdx, layerLabel } = model;

  // Footnotes from the description, and which components each one names.
  const fn = useMemo(() => footnotesFor(pr.body || '', data.nodes, ch), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const compFn = useMemo(() => {
    const m = new Map<string, number[]>();
    for (const f of fn.notes) for (const c of f.comps) m.set(c, [...(m.get(c) || []), f.n]);
    return m;
  }, [fn]);
  const hasNotes = fn.notes.length > 0;
  const activeNote = fnActive ? fn.notes.find((f) => f.n === fnActive) || null : null;
  const inActive = (id: string) => !!activeNote && activeNote.comps.includes(id);
  const fnLabel = (id: string) => (compFn.has(id) ? ` ${compFn.get(id)!.map(sup).join(' ')}` : '');

  const info = useCallback((id: string) => {
    const c = ch[id];
    if (!c) return provider.has(id) ? { color: CROSS, base: 16, kind: 'Contract' } : { color: G.grey, base: 12, kind: 'Unchanged' };
    if (c.status === 'A') return { color: ADDED, base: 22, kind: 'Added' };
    if (c.status === 'D') return { color: REMOVED, base: 22, kind: 'Removed' };
    const b = bucket(c.add + c.del, 1);
    return { color: RAMP[b], base: 16 + b * 4, kind: 'Modified' };
  }, [ch, provider, G]);

  const vis = useMemo(() => {
    let v = data.nodes;
    if (focus === 'changed') v = v.filter((n) => ch[n.id]);
    if (focus === 'impact') v = v.filter((n) => ch[n.id] || impacted.has(n.id) || provider.has(n.id));
    return [...v].sort((a, b) => (layerIdx.get(a.layer) ?? 0) - (layerIdx.get(b.layer) ?? 0) || a.id.localeCompare(b.id));
  }, [data, focus, ch, impacted, provider, layerIdx]);

  // ---------- Main globe scene ----------
  const scene: Scene = useMemo(() => {
    if (mode === 'layers') {
      const groups = data.layers
        .map((l) => {
          const members = vis.filter((n) => n.layer === l.id);
          let a = 0;
          let d = 0;
          let changed = 0;
          const rs: Risk[] = [];
          for (const n of members) {
            if (ch[n.id]) {
              a += ch[n.id].add;
              d += ch[n.id].del;
              changed++;
            }
            rs.push(...(riskIdx.get(n.id) || []));
          }
          return { id: l.id, label: l.label, members, a, d, changed, rb: badgeFor(rs) };
        })
        .filter((g) => g.members.length);
      const gi = new Map(groups.map((g, i) => [g.id, i]));
      const nodes: GNode[] = groups.map((g) => {
        const churn = g.a + g.d;
        const color = churn ? RAMP[bucket(churn, 1)] : G.grey;
        const lit = !activeNote || g.members.some((n) => inActive(n.id));
        return {
          key: `layer:${g.id}`,
          label: `${g.label}${DOT}${g.members.length}${g.changed ? ` (${g.changed} changed, +${g.a} ${MINUS}${g.d})` : ''}`,
          color,
          base: 44 + Math.min(churn, 500) / 10,
          border: activeNote && lit ? { w: 3, color: G.fnBd } : { w: 2, color: G.nodeBd },
          glow: churn ? { color: `${color}66`, scale: 0.6 } : null,
          lit: true,
          selected: false,
          labelAlways: true,
          risk: g.rb,
          dim: lit ? 1 : 0.3,
        };
      });
      const seen = new Set<string>();
      const edges: GEdge[] = [];
      for (const n of vis) for (const t of n.deps) {
        const tn = byId.get(t);
        if (!tn || tn.layer === n.layer || !gi.has(tn.layer) || !gi.has(n.layer)) continue;
        const key = `${n.layer}>${tn.layer}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const chg = !!(ch[n.id] || ch[t]);
        edges.push({ a: gi.get(n.layer)!, b: gi.get(tn.layer)!, w: chg ? 2 : 1.5, color: chg ? CROSS : G.edge, op: chg ? 0.7 : 0.35 });
      }
      return { nodes, edges, frontLabels: true };
    }
    const N = vis.length;
    const small = Math.max(0.3, Math.min(1, Math.sqrt(80 / Math.max(1, N))));
    const idx = new Map(vis.map((n, i) => [n.id, i]));
    const nodes: GNode[] = vis.map((n) => {
      const f = info(n.id);
      const changed = !!ch[n.id];
      const isProv = provider.has(n.id);
      const selected = !!sel && !sel.repo && sel.id === n.id;
      const open = changed && (mode === 'symbols' || expanded.has(n.id));
      let border = { w: 1, color: G.nodeBd, dashed: false };
      if (selected) border = { w: 3, color: G.labelHi, dashed: false };
      else if (f.kind === 'Removed') border = { w: 2, color: G.removedBd, dashed: true };
      else if (f.kind === 'Contract') border = { w: 2, color: G.labelHi, dashed: false };
      else if (impacted.has(n.id)) border = { w: 2, color: G.impactBd, dashed: true };
      if (changed && isProv && !selected) border = { w: 2, color: G.labelHi, dashed: false };
      const hit = !!activeNote && inActive(n.id);
      if (hit && !selected) border = { w: 3, color: G.fnBd, dashed: false };
      if (open && !selected && !hit) border = { w: 2, color: f.color, dashed: false };
      const lit = changed || isProv;
      const nodeRisks = riskIdx.get(n.id);
      const sats: GSat[] | undefined = open
        ? ch[n.id].symbols.slice(0, 10).map((h) => {
            const rb = badgeFor((nodeRisks || []).filter((r) => r.sym === h.qname));
            return {
              key: h.qname,
              label: h.name,
              color: symColor(h),
              d: 6 + Math.min(h.add + h.del, 120) / 15,
              border: selected && selSym === h.qname ? { w: 2, color: G.labelHi } : activeNote?.syms.includes(h.qname) ? { w: 2, color: G.fnBd } : rb ? { w: 2, color: rb.color } : h.kind === 'D' ? { w: 1, color: G.removedBd, dashed: true } : { w: 1, color: G.nodeBd },
              risk: rb?.color ?? null,
              dim: activeNote && !hit ? 0.3 : 1,
            };
          })
        : undefined;
      return {
        key: n.id,
        label: n.name + fnLabel(n.id),
        color: f.color,
        base: f.base * (lit || selected ? Math.max(0.7, small) : small),
        border,
        glow: lit ? { color: `${f.color}88`, scale: 0.9 } : null,
        lit,
        selected,
        open,
        sats,
        risk: badgeFor(nodeRisks),
        dim: activeNote && !hit ? 0.3 : 1,
        emph: hit,
      };
    });
    let edges: GEdge[] = [];
    for (const n of vis) for (const t of n.deps) {
      const b = idx.get(t);
      if (b === undefined) continue;
      const touch = !!sel && !sel.repo && (sel.id === n.id || sel.id === t);
      const chg = !!(ch[n.id] || ch[t]);
      const dimE = activeNote && !(inActive(n.id) && inActive(t)) ? 0.3 : 1;
      edges.push({ a: idx.get(n.id)!, b, w: touch ? 2 : chg ? 1.5 : 1, color: touch ? G.labelHi : chg ? CROSS : G.edge, op: (touch ? 0.95 : chg ? 0.6 : 0.3) * dimE });
    }
    // Very large graphs: keep the edges that matter for the review.
    if (edges.length > 2500) edges = edges.filter((e) => e.color !== G.edge);
    // Focus: the selected component, what it imports and what uses it. Everything else fades back.
    let focus: Set<number> | null = null;
    if (sel && !sel.repo && idx.has(sel.id)) {
      focus = new Set([idx.get(sel.id)!]);
      for (const d of byId.get(sel.id)?.deps || []) if (idx.has(d)) focus.add(idx.get(d)!);
      for (const u of usedBy.get(sel.id) || []) if (idx.has(u)) focus.add(idx.get(u)!);
    }
    return { nodes, edges, frontLabels: N <= 60, focus };
  }, [mode, vis, data.layers, ch, byId, usedBy, info, provider, impacted, sel, selSym, expanded, G, riskIdx, showBadges, activeNote, compFn]); // eslint-disable-line react-hooks/exhaustive-deps

  const satCount = scene.nodes.reduce((a, n) => a + (n.sats?.length || 0), 0);

  // ---------- Selection ----------
  /** Turns the main globe so a component faces the reader, and holds it there. */
  const turnTo = (id: string) => {
    const i = vis.findIndex((n) => n.id === id);
    if (i < 0 || mode === 'layers') return;
    const N = vis.length;
    const y = N === 1 ? 0 : 1 - (2 * (i + 0.5)) / N;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = i * 2.399963;
    faceFront(mainRot, [Math.cos(th) * r, y, Math.sin(th) * r]);
    setAuto(false);
  };

  const clearSelection = useCallback(() => {
    setSel(null);
    setSelSym(null);
    setExpanded(new Set());
  }, []);

  /**
   * One selection at a time: picking a component collapses every other one, clears any footnote
   * highlight, opens its symbols if it changed, and turns it to face the reader. Picking it again
   * (or empty space) clears the selection.
   */
  const select = (key: string, sat?: string, turn = true) => {
    const changed = !!ch[key];
    const already = !!sel && !sel.repo && sel.id === key;
    if (already && !sat) {
      clearSelection();
      return;
    }
    setSel({ repo: null, id: key });
    setSelSym(sat ? (already && selSym === sat ? null : sat) : null);
    setExpanded(changed ? new Set([key]) : new Set());
    setFnActive(null);
    if (!already && turn) turnTo(key);
  };

  const pickMain = (key: string, sat?: string) => {
    if (key.startsWith('layer:')) {
      setZoom(1);
      return;
    }
    select(key, sat);
  };

  /** From a list: the same as picking it on the globe. */
  const pickFromList = (id: string) => select(id);

  const relatedRepos = data.related;
  const relByRepo = new Map(relatedRepos.map((r) => [r.repo, r]));

  let detail: {
    name: string; path: string; swatch: string; lines: string; cross: string; imports: string; usedBy: string; url?: string;
    hunks: SymbolChange[]; hunkLabel: string; noPatch: boolean; risks: Risk[]; isMain: boolean; compId: string; described?: string;
  } | null = null;

  if (sel && !sel.repo) {
    const n = byId.get(sel.id);
    if (n) {
      const c = ch[n.id];
      const f = info(n.id);
      const notes = [...(provider.get(n.id) || []).map((x) => `Consumed downstream by ${x}`), ...(consumer.get(n.id) || []).map((x) => `Calls upstream ${x}`)];
      detail = {
        name: n.name,
        path: `${short(repoFull)}/${n.id}`,
        swatch: f.color,
        lines: c ? `${f.kind}${DOT}+${c.add} ${MINUS}${c.del} lines${c.renamed && c.previousPath ? `${DOT}renamed from ${c.previousPath}` : ''}` : provider.has(n.id) ? 'Unchanged here, but its contract is used by another service' : 'Unchanged in this pull request',
        cross: notes.length ? `${notes.join('. ')}.` : '',
        imports: listNames(n.deps, (id) => byId.get(id)?.name || id),
        usedBy: listNames(usedBy.get(n.id) || [], (id) => byId.get(id)?.name || id),
        url: c?.url,
        hunks: c?.symbols || [],
        hunkLabel: n.name,
        noPatch: !!c?.noPatch,
        risks: riskIdx.get(n.id) || [],
        isMain: true,
        compId: n.id,
        described: hasNotes ? (compFn.has(n.id) ? compFn.get(n.id)!.map((k) => `footnote ${k}`).join(', ') : c ? 'not mentioned in the description' : undefined) : undefined,
      };
    }
  } else if (sel && sel.repo) {
    const r = relByRepo.get(sel.repo);
    const n = r?.nodes.find((x) => x.id === sel.id);
    if (r && n) {
      const h = r.hits.find((x) => x.comp === n.id);
      const lp = r.prs.find((x) => x.changes[n.id]);
      const c: FileChange | undefined = lp?.changes[n.id];
      const imp = r.dirs.down ? dependentsOf(r.nodes, new Set(r.hits.map((x) => x.comp))) : new Set<string>();
      const fromName = (id: string) => byId.get(id)?.name || id;
      const notes: string[] = [];
      if (h) notes.push(`${r.dirs.down ? 'Uses' : 'Used by'} ${short(repoFull)} ${fromName(h.from)} over ${h.via}${h.detail ? ` (${h.detail})` : ''}${h.indirect ? '; that component is reached through dependents of the changed ones' : ''}`);
      if (lp) notes.push(`Changed in ${short(r.repo)} #${lp.number} (${lp.title}), linked to this pull request`);
      const rById = new Map(r.nodes.map((x) => [x.id, x]));
      const rUsedBy = r.nodes.filter((x) => x.deps.includes(n.id)).map((x) => x.id);
      detail = {
        name: n.name,
        path: `${short(r.repo)}/${n.id}`,
        swatch: c ? changeColor(c) : h ? CROSS : G.grey,
        lines: c
          ? `${kindWord(c.status)} by linked #${lp!.number}${DOT}+${c.add} ${MINUS}${c.del} lines`
          : h ? `${r.dirs.down ? 'Consumes a changed contract' : 'Called by a changed component'}${DOT}not changed in this pull request` : imp.has(n.id) ? `Depends on a touched contract inside ${short(r.repo)}` : 'Not reached by this pull request',
        cross: notes.length ? `${notes.join('. ')}.` : '',
        imports: listNames(n.deps, (id) => rById.get(id)?.name || id),
        usedBy: listNames(rUsedBy, (id) => rById.get(id)?.name || id),
        url: c?.url,
        hunks: c?.symbols || [],
        hunkLabel: `${n.name} (#${lp?.number})`,
        noPatch: !!c?.noPatch,
        risks: r.prs.flatMap((x) => x.risks.map(mark)).filter((x) => x.comp === n.id),
        isMain: false,
        compId: n.id,
      };
    }
  }

  const anySym = !!detail?.hunks.some((h) => h.qname === selSym);

  // ---------- Related globes ----------
  const contractCount = relatedRepos.filter((r) => r.hits.length).length;
  const linkedCount = relatedRepos.reduce((a, r) => a + r.prs.length, 0);
  const relShown = relatedRepos.filter((r) => !relHidden.has(r.repo));
  const dirLabel = (r: RelatedGraph) => [r.dirs.down ? 'Downstream' : null, r.dirs.up ? 'Upstream' : null, r.dirs.linked ? (r.prs.length === 1 ? 'Linked PR' : 'Linked PRs') : null].filter(Boolean).join(DOT);
  let relSummary = 'No other repository uses a component this pull request changes, and no linked pull requests were found.';
  if (relatedRepos.length) {
    const down = relatedRepos.filter((r) => r.dirs.down).length;
    const up = relatedRepos.filter((r) => r.dirs.up).length;
    relSummary = [plural(relatedRepos.length, 'repository'), down ? `${down} downstream (consume what changed)` : null, up ? `${up} upstream (called by what changed)` : null, linkedCount ? plural(linkedCount, 'linked pull request') : null, showRelated ? `showing ${relShown.length} of ${relatedRepos.length}` : null].filter(Boolean).join(DOT);
  }

  const describedChanged = new Set(fn.notes.flatMap((f) => f.comps.filter((c) => ch[c])));
  const unmentioned = Object.keys(ch).filter((c) => !describedChanged.has(c));
  const fnSummary = hasNotes
    ? [plural(fn.notes.length, 'footnote'), `${describedChanged.size} of ${plural(Object.keys(ch).length, 'changed component')} described`, unmentioned.length ? `${unmentioned.length} not described` : null, fn.intro || null].filter(Boolean).join(DOT)
    : pr.body?.trim() ? 'The description has no bullet points, so nothing could be numbered.' : 'This pull request has no description.';

  const list = Object.entries(ch)
    .map(([id, c]) => {
      const rb = riskBadge(riskIdx.get(id));
      return { id, c, churn: c.add + c.del, rb, rank: rb ? SEV_RANK[rb.top] + 1 : 0 };
    })
    .sort((a, b) => b.rank - a.rank || b.churn - a.churn);
  const sumA = list.reduce((a, x) => a + x.c.add, 0);
  const sumD = list.reduce((a, x) => a + x.c.del, 0);
  const baseLine = `Base: ${data.snapshot.sample ? `${data.snapshot.ref} (sample snapshot)` : `${data.snapshot.ref} @ ${data.snapshot.sha.slice(0, 7)}`}${DOT}${
    mode === 'layers' ? `${scene.nodes.length} layers, ${vis.length} components` : `showing ${vis.length} of ${data.nodes.length} components${satCount ? `, ${satCount} symbols` : ''}`
  }${data.snapshot.totalFiles > data.snapshot.shownFiles ? ` (repository has ${data.snapshot.totalFiles.toLocaleString()} files)` : ''}`;
  const hint = sel && !sel.repo && mode !== 'layers'
    ? `Showing ${byId.get(sel.id)?.name || 'the selection'}, what it imports and what uses it. Click empty space to see everything again.`
    : mode === 'layers' ? 'Zoomed out to layers. Select a layer or zoom in for components.' : mode === 'symbols' ? 'Symbol level: every changed component is expanded. Pinch or scroll to zoom.' : summarize && prRisks.some((r) => !r.done) ? 'Drag in any direction to rotate freely. Pinch or scroll to zoom. Select a badged node to read its risks.' : 'Drag in any direction to rotate freely. Pinch or scroll to zoom. Select a changed component to expand it.';
  const [sbg, sfg] = T.status[pr.status];
  const [cdot, cfg] = T.ci[pr.ci];
  const prBadge = riskBadge(prRisks);

  // ---------- Review risks panel ----------
  const symName = (q: string, hunks: SymbolChange[]) => hunks.find((h) => h.qname === q)?.name || q.split('.').pop() || q;
  let riskRows: Risk[] = [];
  let riskSummary = '';
  let riskEmpty = '';
  let riskFiltered = false;
  let sevChips: Array<{ color: string; text: string }> = [];
  if (detail) {
    const items = detail.risks;
    const filtered = selSym ? items.filter((r) => r.sym === selSym) : items;
    riskFiltered = !!selSym && items.some((r) => r.sym);
    riskRows = [...filtered].sort((a, b) => Number(a.done) - Number(b.done) || SEV_RANK[b.sev] - SEV_RANK[a.sev]);
    const open = items.filter((r) => !r.done).length;
    riskSummary = items.length
      ? `${plural(open, 'open risk')}${items.length - open ? `, ${items.length - open} resolved` : ''} on ${detail.hunkLabel}${selSym ? `${DOT}filtered to ${symName(selSym, detail.hunks)}()` : ''}`
      : `No review comments on ${detail.hunkLabel}`;
    riskEmpty = selSym && !filtered.length ? `No comments on ${symName(selSym, detail.hunks)}(). Show all symbols to see the rest of ${detail.name}.` : 'No reviewer or agent has commented on this component yet.';
  } else {
    const open = prRisks.filter((r) => !r.done);
    const counts: Partial<Record<keyof typeof SEV, number>> = {};
    for (const r of open) counts[r.sev] = (counts[r.sev] || 0) + 1;
    sevChips = (['high', 'medium', 'low', 'info'] as const).filter((k) => counts[k]).map((k) => ({ color: SEV[k][0], text: `${counts[k]} ${SEV[k][1].toLowerCase()}` }));
    riskSummary = prRisks.length ? `${plural(open.length, 'open risk')} across ${plural(riskIdx.size, 'component')}${prRisks.length - open.length ? `${DOT}${prRisks.length - open.length} resolved` : ''}` : 'No review comments on this pull request yet';
    riskEmpty = prRisks.length ? 'Select a badged component or symbol to read its risks.' : 'Reviewer and agent comments will appear here, summarised to one line each.';
  }

  return (
    <div className="review">
      <div className="col" style={{ gap: 14 }}>
        {backRow}
        <div className="row" style={{ alignItems: 'center', gap: '12px 16px' }}>
          <h1>{pr.title}</h1>
          <span className="badge" style={{ background: sbg, color: sfg }}>{STATUS_LABEL[pr.status]}</span>
          <span className="ci" style={{ color: cfg }}><span className="ci-dot" style={{ background: cdot }} /><span>CI {CI_LABEL[pr.ci]}</span></span>
          {prBadge && (
            <span className="badge" style={{ background: prBadge.color, color: '#FFFFFF' }}>
              {plural(prBadge.n, 'open risk')}{DOT}highest {SEV[prBadge.top][1].toLowerCase()}
            </span>
          )}
          {contractCount > 0 && (
            <span className="badge" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: 'var(--reachBg)', color: 'var(--reachFg)' }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: CROSS }} />
              <span>Reaches {plural(contractCount, 'other service')}</span>
            </span>
          )}
          {linkedCount > 0 && (
            <span className="badge" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: 'var(--linkBg)', color: 'var(--linkFg)' }}>
              <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1 1" /><path d="M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l1-1" /></svg>
              <span>{plural(linkedCount, 'linked pull request')}</span>
            </span>
          )}
        </div>
        <div style={{ fontSize: 14, color: 'var(--muted)' }}>
          {pr.branch} into {pr.base}{DOT}opened by {pr.author} {fmtAgo(pr.createdAt)}{DOT}updated {fmtAgo(pr.updatedAt)}
          {pr.url && <>{DOT}<a href={pr.url} target="_blank" rel="noreferrer">View on GitHub</a></>}
          {!data.snapshot.sample && <>{DOT}<button className="link-btn" style={{ minHeight: 0, padding: 0, fontSize: 14 }} onClick={onRefresh}>Refresh</button></>}
        </div>
        {!!data.warnings.length && <div className="banner warn">{data.warnings.map((w) => <div key={w}>{w}</div>)}</div>}
      </div>

      <div className="col" style={{ gap: 20 }}>
        <section className="panel" aria-label="Component graph">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <h2>{short(repoFull)} #{pr.number}</h2>
              <div className="sub">{baseLine}</div>
            </div>
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              <div className="seg" role="group" aria-label="Show">
                {([['all', 'All components'], ['impact', 'Changes + dependents'], ['changed', 'Changes only']] as Array<[Focus, string]>).map(([id, label]) => (
                  <button key={id} className={focus === id ? 'on' : ''} aria-pressed={focus === id} onClick={() => setFocus(id)}>{label}</button>
                ))}
              </div>
              <div className="zoom">
                <button aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}>&#8722;</button>
                <span aria-live="polite">{(Math.round(zoom * 10) / 10).toString()}&times;{DOT}{modeLabel}</span>
                <button aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, z * 1.25))}>+</button>
              </div>
              <button className="gbtn" onClick={() => setAuto(!auto)}>{auto ? 'Pause rotation' : 'Auto-rotate'}</button>
              <button className="gbtn" onClick={() => { resetRotation(); setZoom(1); setExpanded(new Set()); setSelSym(null); setFnActive(null); }}>Reset view</button>
              {summarize && <button className="gbtn" onClick={() => setBadges(!badges)}>{badges ? 'Hide risk badges' : 'Show risk badges'}</button>}
              {sel && <button className="gbtn" onClick={clearSelection} style={{ borderColor: G.labelHi }}>Clear selection</button>}
            </div>
          </div>
          <Globe scene={scene} bg={G} designSize={640} radius={282} fill zoom={zoom} onZoom={setZoom} onPick={pickMain} onBackground={sel && !sel.repo ? clearSelection : undefined} hint={hint} rotation={mainRot}
            label={`Globe of ${vis.length} components in ${repoFull}; ${list.length} changed. Use the Changed components list to select one.`} />
          <div className="legend">
            <b>Lines changed</b>
            {[['1 to 19', RAMP[0]], ['20 to 59', RAMP[1]], ['60 to 149', RAMP[2]], ['150 to 299', RAMP[3]], ['300 or more', RAMP[4]], ['Added', ADDED]].map(([l, c]) => (
              <span key={l} className="lg"><i style={{ background: c }} />{l}</span>
            ))}
            <span className="lg"><i style={{ background: REMOVED, border: `2px dashed ${G.removedBd}` }} />Removed</span>
            <span className="lg"><i style={{ background: G.grey }} />Unchanged</span>
            <span className="lg"><i style={{ background: G.grey, border: `2px dashed ${G.impactBd}` }} />Depends on a changed component</span>
            <span className="lg"><i style={{ background: CROSS, border: `2px solid ${G.labelHi}` }} />Contract used by another service</span>
            <span className="lg"><i style={{ width: 8, height: 8, background: RAMP[1], boxShadow: `0 0 6px ${RAMP[1]}` }} />Symbol inside a changed component</span>
            {summarize && (
              <span className="lg"><span className="risk-pill" style={{ background: SEV.high[0], minWidth: 16, height: 16, fontSize: 10, lineHeight: '16px', padding: '0 4px' }}>2</span>Open review risks, colour = highest severity</span>
            )}
            <span className="lg"><span style={{ font: "600 12px Inter, sans-serif", color: 'var(--g-text)' }}>name {sup(1)} {sup(2)}</span>Footnote numbers from the description</span>
          </div>
        </section>

        {/* Everything about the selection sits below the globe, which gets the full width. */}
        <div className="details">
          <section className="card col" style={{ gap: 12 }}>
            <div>
              <h2>Changed components</h2>
              <div className="sub">{plural(list.length, 'component')} changed{DOT}+{sumA} {MINUS}{sumD}</div>
            </div>
            <div className="clist">
              {list.map(({ id, c, rb }) => {
                const n = byId.get(id);
                const f = info(id);
                const on = !!sel && !sel.repo && sel.id === id;
                const prov = provider.get(id);
                return (
                  <button key={id} className={`citem${on ? ' on' : ''}`} aria-pressed={on} onClick={() => pickFromList(id)}>
                    <span className="cswatch" style={{ background: f.color }} />
                    <span style={{ flex: '1 1 auto', minWidth: 0 }}>
                      <span className="cname">{(n?.name || id) + fnLabel(id)}</span>
                      <span className="cmeta">{[layerLabel.get(n?.layer || '') || 'Root', f.kind, prov ? `used by ${plural(prov.length, 'service')}` : null, hasNotes && !compFn.has(id) ? 'not in description' : null].filter(Boolean).join(DOT)}</span>
                    </span>
                    {rb && <span className="risk-pill" style={{ background: rb.color }} aria-label={`${plural(rb.n, 'open risk')}, highest ${SEV[rb.top][1].toLowerCase()}`}>{rb.n}</span>}
                    <span className="cnums"><span className="plus">+{c.add}</span><span className="minus">{MINUS}{c.del}</span></span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="card col" style={{ gap: 10 }}>
            <h2>Component detail</h2>
            {!detail && <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: 'var(--muted)' }}>Select a component on any globe or in the list. A changed component expands into its symbols; its risks and change set appear below.</p>}
            {detail && (
              <div className="col" style={{ gap: 10 }}>
                <div className="row" style={{ alignItems: 'center', gap: 10, flexWrap: 'nowrap' }}>
                  <span className="cswatch" style={{ background: detail.swatch }} />
                  <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)', overflowWrap: 'anywhere' }}>{detail.name}</span>
                </div>
                <div className="detail-path">{detail.path}</div>
                <div style={{ fontSize: 14, color: 'var(--text)' }}>
                  {detail.lines}
                  {detail.url && <>{DOT}<a href={detail.url} target="_blank" rel="noreferrer">Open diff on GitHub</a></>}
                </div>
                {detail.cross && <div className="cross">{detail.cross}</div>}
                {detail.described && <div className="kv"><b>Described in: </b><span>{detail.described}</span></div>}
                <div className="kv"><b>Imports: </b><span>{detail.imports}</span></div>
                <div className="kv"><b>Used by: </b><span>{detail.usedBy}</span></div>
              </div>
            )}
          </section>

          <section className="card col" style={{ gap: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <div>
                <h2>Review risks</h2>
                <div className="sub">{riskSummary}</div>
              </div>
              {riskFiltered && <button className="btn small" onClick={() => setSelSym(null)}>Show all symbols</button>}
            </div>
            {riskRows.length > 0 ? (
              <div className="col" style={{ gap: 8, maxHeight: 420, overflowY: 'auto' }}>
                {riskRows.map((r) => {
                  const inChangeSet = !!r.sym && !!detail?.hunks.some((h) => h.qname === r.sym);
                  return (
                    <div key={r.id} className={`risk${r.done ? ' done' : ''}${r.sym && r.sym === selSym ? ' on' : ''}`}>
                      <div className="row" style={{ alignItems: 'center', gap: 8 }}>
                        <span className="sev" style={{ background: SEV[r.sev][0] }}>{SEV[r.sev][1]}</span>
                        <span style={{ font: '600 12px Inter, sans-serif', color: 'var(--text)' }}>{r.cat}</span>
                        <span className="mono" style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>{r.sym ? `${symName(r.sym, detail?.hunks || [])}()` : 'whole component'}</span>
                      </div>
                      <div style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45, color: 'var(--text)', textDecoration: r.done ? 'line-through' : 'none' }}>{r.summary}</div>
                      <div className="row" style={{ alignItems: 'center', gap: '6px 8px', marginTop: 8 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--muted)' }}>
                          <span style={{ width: 7, height: 7, borderRadius: '50%', background: r.by === 'agent' ? '#A78BFA' : 'var(--accent)' }} />
                          <span>{r.by === 'agent' ? `agent ${r.who}` : `@${r.who}`}{r.replies ? `${DOT}${plural(r.replies, 'reply')}` : ''}{r.done ? `${DOT}resolved` : ''}</span>
                        </span>
                        {inChangeSet && detail && (
                          <button className="mini-btn" onClick={() => { if (detail.isMain) setExpanded((e) => new Set([...e, detail.compId])); setSelSym(r.sym); }}>Show symbol</button>
                        )}
                        <button className="mini-btn" aria-expanded={openRisk === r.id} onClick={() => setOpenRisk(openRisk === r.id ? null : r.id)}>{openRisk === r.id ? 'Hide comment' : 'Original comment'}</button>
                        <button className="mini-btn" title="Marks it on this machine only; nothing is written to GitHub" onClick={() => toggleRisk(r)}>{r.done ? 'Reopen' : 'Resolve'}</button>
                        {r.url && <a className="mini-btn" href={r.url} target="_blank" rel="noreferrer">On GitHub</a>}
                      </div>
                      {openRisk === r.id && <div className="orig">{r.text}</div>}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="col" style={{ gap: 10 }}>
                <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: 'var(--muted)' }}>{summarize ? riskEmpty : 'Risk summaries are turned off in Settings.'}</p>
                {summarize && sevChips.length > 0 && (
                  <div className="row" style={{ gap: 6 }}>
                    {sevChips.map((k) => (
                      <span key={k.text} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 999, border: '1px solid var(--bd)', fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: k.color }} />
                        <span>{k.text}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {detail && (detail.hunks.length > 0 || detail.noPatch) && (
            <section className="card col wide" style={{ gap: 12 }}>
              <div>
                <h2>Change set</h2>
                <div className="sub">
                  {detail.noPatch ? 'GitHub shows no diff for this file (binary, or too large to display).' : `${plural(detail.hunks.length, 'symbol')} touched in ${detail.hunkLabel}${anySym ? `${DOT}filtered to ${detail.hunks.find((h) => h.qname === selSym)?.name}` : `${DOT}select one to filter`}`}
                </div>
              </div>
              <div className="hunks">
                {detail.hunks.map((h) => {
                  const isSel = selSym === h.qname;
                  const open = !anySym || isSel;
                  const hb = riskBadge(detail!.risks.filter((r) => r.sym === h.qname));
                  return (
                    <div key={h.qname} className={`hunk${isSel ? ' on' : ''}`}>
                      <button className="hunk-head" aria-expanded={open} onClick={() => setSelSym(isSel ? null : h.qname)}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <span style={{ flex: 'none', width: 10, height: 10, borderRadius: '50%', background: symColor(h) }} />
                          <span className="hunk-name" title={h.qname}>{h.name}</span>
                          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{h.kind === 'A' ? 'added' : h.kind === 'D' ? 'removed' : 'modified'}{h.type && h.type !== 'file' && h.type !== 'function' ? ` ${h.type}` : ''}</span>
                          {hb && <span className="risk-pill" style={{ background: hb.color, minWidth: 18, height: 18, fontSize: 10, lineHeight: '18px', padding: '0 5px' }}>{hb.n}</span>}
                        </span>
                        <span className="mono" style={{ flex: 'none', display: 'inline-flex', gap: 8, fontSize: 12, fontWeight: 600 }}>
                          <span className="plus">+{h.add}</span>
                          <span className="minus">{MINUS}{h.del}</span>
                        </span>
                      </button>
                      {open && (
                        <div className="hunk-lines">
                          {h.lines.map((l, i) => (
                            <div key={i} className={`dl ${l.t}`}>
                              <span className="m">{l.t === 'add' ? '+' : l.t === 'del' ? MINUS : ''}</span>
                              <span>{l.s}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      <section className="card col" style={{ gap: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <h2>Footnotes from the description</h2>
            <div className="sub">{fnSummary}</div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {fnActive && <button className="btn" style={{ fontSize: 13, borderColor: 'var(--accent)', background: 'var(--selBg)' }} onClick={() => setFnActive(null)}>Clear highlight</button>}
            {pr.body?.trim() && <button className="btn" style={{ fontSize: 13 }} aria-expanded={showDesc} onClick={() => setShowDesc(!showDesc)}>{showDesc ? 'Hide description' : 'Show full description'}</button>}
          </div>
        </div>
        {showDesc && <div style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--thead)', border: '1px solid var(--bd)', fontSize: 13, lineHeight: 1.6, color: 'var(--body)', whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{pr.body}</div>}
        {hasNotes ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 12 }}>
            {fn.notes.map((f) => {
              const on = fnActive === f.n;
              const missing = f.comps.filter((c) => !ch[c]);
              const note = !f.comps.length
                ? { text: 'No component matched this line', fg: 'var(--muted)' }
                : missing.length
                  ? { text: `${missing.map((c) => byId.get(c)?.name || c).join(', ')} ${missing.length === 1 ? 'is' : 'are'} mentioned but not in the diff`, fg: 'var(--reachFg)' }
                  : { text: `All ${f.comps.length === 1 ? 'mentioned component is' : 'mentioned components are'} in the diff`, fg: 'var(--plus)' };
              return (
                <div key={f.n} style={{ display: 'flex', gap: 12, padding: '12px 14px', borderRadius: 12, border: `1px solid ${on ? 'var(--accent)' : 'var(--bd)'}`, background: on ? 'var(--selBg)' : 'var(--card)' }}>
                  <span style={{ flex: 'none', width: 26, height: 26, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'var(--accent)', color: 'var(--onAccent)', font: '600 12px Inter, sans-serif' }}>{f.n}</span>
                  <div className="col" style={{ flex: '1 1 auto', minWidth: 0, gap: 8 }}>
                    <div style={{ fontSize: 14, lineHeight: 1.5, color: 'var(--text)', overflowWrap: 'anywhere' }}>{f.text}</div>
                    {f.comps.length > 0 && (
                      <div className="row" style={{ gap: 6 }}>
                        {f.comps.map((c) => {
                          const inDiff = !!ch[c];
                          const selOn = !!sel && !sel.repo && sel.id === c;
                          return (
                            <button key={c} className="mono" title={c} onClick={() => pickFromList(c)} style={{ minHeight: 32, padding: '0 10px', borderRadius: 999, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, border: `1px solid ${selOn ? 'var(--accent)' : inDiff ? 'var(--bd2)' : 'var(--bd)'}`, background: selOn ? 'var(--selBg)' : 'var(--card)', color: inDiff ? 'var(--text)' : 'var(--muted)' }}>
                              <span style={{ width: 8, height: 8, borderRadius: '50%', background: inDiff ? info(c).color : G.grey }} />
                              <span>{byId.get(c)?.name || c}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontSize: 12, color: note.fg }}>{note.text}</span>
                      {f.comps.length > 0 && <button className="mini-btn" onClick={() => { if (!on) clearSelection(); setFnActive(on ? null : f.n); }}>{on ? 'Clear highlight' : 'Highlight on globe'}</button>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: 'var(--muted)' }}>This pull request has no description bullets to derive footnotes from.</p>
        )}
        {hasNotes && unmentioned.length > 0 && (
          <div className="row" style={{ alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 10, background: 'var(--reachBg)', color: 'var(--reachFg)', fontSize: 13 }}>
            <span style={{ fontWeight: 600 }}>Changed but not described:</span>
            {unmentioned.slice(0, 40).map((c) => (
              <button key={c} className="mono" title={c} onClick={() => pickFromList(c)} style={{ minHeight: 32, padding: '0 10px', borderRadius: 999, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, border: '1px solid var(--reachFg)', background: 'var(--card)', color: 'var(--reachFg)' }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: info(c).color }} />
                <span>{byId.get(c)?.name || c}</span>
              </button>
            ))}
            {unmentioned.length > 40 && <span>and {unmentioned.length - 40} more</span>}
          </div>
        )}
      </section>

      <section className="card col" style={{ gap: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <h2>Related services and linked pull requests</h2>
            <div className="sub">{relSummary}</div>
          </div>
          {relatedRepos.length > 0 && (
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              {relatedRepos.map((r) => {
                const on = !relHidden.has(r.repo);
                return (
                  <button key={r.repo} className="chip" aria-pressed={on} style={{ fontSize: 13, padding: '0 14px', borderColor: on ? 'var(--accent)' : 'var(--bd2)', background: on ? 'var(--selBg)' : 'var(--card)' }}
                    onClick={() => setRelHidden((h) => { const n = new Set(h); if (on) n.add(r.repo); else n.delete(r.repo); return n; })}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: r.dirs.linked && !r.hits.length ? LINKED : r.dirs.down ? CROSS : UPSTREAM }} />
                    <span>{short(r.repo)}{DOT}{dirLabel(r).toLowerCase()}</span>
                  </button>
                );
              })}
              <button className="btn primary" style={{ padding: '0 16px' }} onClick={() => setShowRelated(!showRelated)}>{showRelated ? 'Hide related globes' : 'Show related globes'}</button>
            </div>
          )}
        </div>
        {showRelated && relShown.length > 0 && (
          <div className="rel-grid">
            {relShown.map((r) => (
              <RelatedGlobe key={r.repo} r={r} G={G} T={T} short={short} showBadges={showBadges} mark={mark} repoFull={repoFull} mainName={(id) => byId.get(id)?.name || id} sel={sel}
                onPick={(id) => { setSel(sel && sel.repo === r.repo && sel.id === id ? null : { repo: r.repo, id }); setSelSym(null); setExpanded(new Set()); setFnActive(null); }}
                onClear={clearSelection}
                onOpenLinked={onOpenLinked} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function RelatedGlobe({ r, G, T, short, repoFull, mainName, sel, onPick, onClear, onOpenLinked, showBadges, mark }: {
  r: RelatedGraph; G: Background; T: Theme; short: (s: string) => string; repoFull: string; mainName: (id: string) => string; sel: Sel;
  showBadges: boolean; mark: (r: Risk) => Risk; onClear: () => void;
  onPick: (id: string) => void; onOpenLinked: (lp: LinkedPr) => void;
}) {
  const hits = useMemo(() => new Map(r.hits.map((h) => [h.comp, h])), [r]);
  const imp = useMemo(() => (r.dirs.down ? dependentsOf(r.nodes, new Set(hits.keys())) : new Set<string>()), [r, hits]);
  const lpCh = useMemo(() => {
    const m = new Map<string, FileChange>();
    for (const lp of r.prs) for (const [id, c] of Object.entries(lp.changes)) m.set(id, c);
    return m;
  }, [r]);
  const lpRisk = useMemo(() => {
    const m = new Map<string, Risk[]>();
    for (const lp of r.prs) for (const k of lp.risks.map(mark)) m.set(k.comp, [...(m.get(k.comp) || []), k]);
    return m;
  }, [r, mark]);
  const scene: Scene = useMemo(() => {
    const N = r.nodes.length;
    const small = Math.max(0.35, Math.min(1, Math.sqrt(60 / Math.max(1, N))));
    const idx = new Map(r.nodes.map((n, i) => [n.id, i]));
    const nodes: GNode[] = r.nodes.map((n) => {
      const isHit = hits.has(n.id);
      const isImp = imp.has(n.id);
      const c = lpCh.get(n.id);
      const selected = !!sel && sel.repo === r.repo && sel.id === n.id;
      const base = c ? (c.status === 'M' ? 14 + bucket(c.add + c.del, 1) * 3 : 18) : isHit ? 16 : isImp ? 12 : 9;
      const color = c ? changeColor(c) : isHit ? CROSS : G.grey;
      let border = { w: 1, color: G.nodeBd, dashed: false };
      if (selected) border = { w: 3, color: G.labelHi, dashed: false };
      else if (isHit) border = { w: 2, color: G.labelHi, dashed: false };
      else if (c && c.status === 'D') border = { w: 2, color: G.removedBd, dashed: true };
      else if (isImp) border = { w: 2, color: G.impactBd, dashed: true };
      const lit = isHit || isImp || selected || !!c;
      return { key: n.id, label: n.name, color, base: base * (lit ? Math.max(0.75, small) : small), border, glow: isHit || c ? { color: `${color}88`, scale: 0.9 } : null, lit, selected, risk: showBadges ? riskBadge(lpRisk.get(n.id)) : null };
    });
    let edges: GEdge[] = [];
    for (const n of r.nodes) for (const t of n.deps) {
      const b = idx.get(t);
      if (b === undefined) continue;
      const touch = !!sel && sel.repo === r.repo && (sel.id === n.id || sel.id === t);
      const hot = hits.has(n.id) || hits.has(t) || imp.has(n.id) || imp.has(t) || lpCh.has(n.id) || lpCh.has(t);
      edges.push({ a: idx.get(n.id)!, b, w: touch ? 2 : hot ? 1.5 : 1, color: touch ? G.labelHi : hot ? CROSS : G.edge, op: touch ? 0.95 : hot ? 0.6 : 0.3 });
    }
    if (edges.length > 1500) edges = edges.filter((e) => e.color !== G.edge);
    let focus: Set<number> | null = null;
    if (sel && sel.repo === r.repo && idx.has(sel.id)) {
      focus = new Set([idx.get(sel.id)!]);
      for (const n of r.nodes) {
        if (n.id === sel.id) for (const d of n.deps) if (idx.has(d)) focus.add(idx.get(d)!);
        if (n.deps.includes(sel.id)) focus.add(idx.get(n.id)!);
      }
    }
    return { nodes, edges, frontLabels: N <= 40, focus };
  }, [r, hits, imp, lpCh, sel, G, lpRisk, showBadges]);

  const vias = Array.from(new Set(r.hits.map((h) => h.via)));
  const sub = [
    r.hits.length ? `${plural(r.hits.length, 'contract')} touched via ${vias.join(', ')}${imp.size ? `, ${plural(imp.size, 'dependent')} inside` : ''}` : null,
    r.prs.length ? `${plural(lpCh.size, 'component')} changed by ${r.prs.length === 1 ? 'its linked PR' : 'its linked PRs'}` : null,
    `${r.nodes.length} components${r.totalFiles > r.nodes.length ? ` of ${r.totalFiles.toLocaleString()} files` : ''}`,
  ].filter(Boolean).join(DOT);
  const linkedOnly = r.dirs.linked && !r.hits.length;
  const dir = [r.dirs.down ? 'Downstream' : null, r.dirs.up ? 'Upstream' : null, r.dirs.linked ? (r.prs.length === 1 ? 'Linked PR' : 'Linked PRs') : null].filter(Boolean).join(DOT);
  const nameIn = new Map(r.nodes.map((n) => [n.id, n.name]));

  return (
    <div className="rel">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div>
          <div className="rel-title">{short(r.repo)}</div>
          <div className="rel-sub">{sub}</div>
        </div>
        <span className="rel-badge" style={{ background: linkedOnly ? G.linkBg : r.dirs.down ? G.downBg : G.upBg, color: linkedOnly ? G.linkFg : r.dirs.down ? G.downFg : G.upFg }}>{dir}</span>
      </div>
      {r.nodes.length ? (
        <Globe scene={scene} bg={G} designSize={400} radius={150} onPick={onPick} onBackground={sel && sel.repo === r.repo ? onClear : undefined} hint="Drag to rotate" rotation={relRot} label={`Globe of ${r.nodes.length} components in ${r.repo}`} />
      ) : (
        <div className="rel-sub" style={{ padding: '12px 0' }}>This repository&rsquo;s snapshot could not be read, so only its links are listed.</div>
      )}
      {r.prs.map((lp) => {
        const [sbg, sfg] = T.status[lp.status];
        const lrb = riskBadge(lp.risks.map(mark));
        return (
          <div key={lp.id} className="row" style={{ alignItems: 'center', gap: '10px 12px', padding: '10px 12px', borderRadius: 10, border: `1px solid ${G.btnBd}`, background: G.btn }}>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <div className="row" style={{ alignItems: 'center', gap: 8 }}>
                <span className="mono" style={{ fontSize: 12, fontWeight: 600, color: G.muted }}>#{lp.number}</span>
                <span style={{ fontSize: 14, fontWeight: 600, color: G.text }}>{lp.title}</span>
              </div>
              <div style={{ marginTop: 3, fontSize: 12, color: G.muted }}>{[lp.branch, lp.author, `+${lp.additions} ${MINUS}${lp.deletions}`, lrb ? plural(lrb.n, 'open risk') : 'no open risks', `updated ${fmtAgo(lp.updatedAt)}`].join(DOT)}</div>
            </div>
            <span style={{ display: 'inline-block', padding: '4px 9px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: sbg, color: sfg }}>{STATUS_LABEL[lp.status]}</span>
            <button onClick={() => onOpenLinked(lp)} style={{ minHeight: 44, padding: '0 14px', borderRadius: 8, border: 0, cursor: 'pointer', font: '600 13px Inter, sans-serif', background: G.segOn, color: G.segOnText, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Open its globe</span>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3l5 5-5 5" /></svg>
            </button>
          </div>
        );
      })}
      {r.hits.length > 0 && (
        <div className="rel-hits">
          {r.hits.slice(0, 12).map((h) => (
            <div key={`${h.from}>${h.comp}`} className="rel-hit">
              <i />
              <span>{mainName(h.from)} {ARROW} {nameIn.get(h.comp) || h.comp}{DOT}{h.via}{h.detail ? ` (${h.detail})` : ''}{h.indirect ? `${DOT}reached through ${short(repoFull)} dependents` : ''}</span>
            </div>
          ))}
          {r.hits.length > 12 && <div>and {plural(r.hits.length - 12, 'more contract')}</div>}
        </div>
      )}
    </div>
  );
}
