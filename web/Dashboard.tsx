// The review queue: open pull requests in the watched repositories, filtered by time window and status.

import { useEffect, useMemo, useState } from 'react';
import type { Dashboard as DashData, PrSummary, Setup, WindowId } from '../shared/types';
import { api } from './api';
import { SEV, riskBadge, type Theme } from './theme';
import { DOT, INTERVALS, MINUS, WINDOW_LABELS, fmtAgo, fmtSince, inWindow, plural } from './util';

const STATUS_LABEL: Record<PrSummary['status'], string> = { needs: 'Needs review', changes: 'Changes requested', approved: 'Approved', draft: 'Draft' };
const CI_LABEL: Record<PrSummary['ci'], string> = { pass: 'Passing', fail: 'Failing', pending: 'Running', none: 'No checks' };

interface Filters {
  timeFilter?: WindowId | 'custom';
  customDays?: number;
  filter?: 'all' | PrSummary['status'];
  repo?: string;
  author?: string;
}
const FILTERS_KEY = 'pulleeyy-dashboard-filters';
function loadFilters(): Filters {
  try {
    return JSON.parse(sessionStorage.getItem(FILTERS_KEY) || '{}') as Filters;
  } catch {
    return {};
  }
}
function saveFilters(f: Filters) {
  try {
    sessionStorage.setItem(FILTERS_KEY, JSON.stringify(f));
  } catch {
    /* storage unavailable */
  }
}

export function shortRepo(full: string, multiOwner: boolean) {
  return multiOwner ? full : full.split('/')[1] || full;
}

/** Repositories a PR reaches through contracts and linked PRs, for the Reach column. */
export function reachOf(p: PrSummary) {
  const repos = new Set<string>((p.reach || []).map((r) => r.repo.toLowerCase()));
  for (const l of p.linked) repos.add(l.repo.toLowerCase());
  repos.delete(`${p.owner}/${p.repo}`.toLowerCase());
  return { repos: repos.size, linked: p.linked.length, known: p.reach !== null || p.linked.length > 0 };
}

interface Props {
  setup: Setup;
  theme: Theme;
  onOpen: (pr: PrSummary) => void;
  onOpenRef: (owner: string, repo: string, n: number) => void;
  onSettings: () => void;
}

export function Dashboard({ setup, theme: T, onOpen, onOpenRef, onSettings }: Props) {
  const [data, setData] = useState<DashData | null>(null);
  const [error, setError] = useState('');
  // Filters survive leaving for a review and coming back (kept for this browser tab).
  const saved = loadFilters();
  const [timeFilter, setTimeFilter] = useState<WindowId | 'custom'>(saved.timeFilter ?? setup.window);
  const [customDays, setCustomDays] = useState(saved.customDays ?? 14);
  const [filter, setFilter] = useState<'all' | PrSummary['status']>(saved.filter ?? 'all');
  const [repoFilter, setRepoFilter] = useState<string>(saved.repo ?? 'all');
  const [authorFilter, setAuthorFilter] = useState<string>(saved.author ?? 'all');
  useEffect(() => {
    saveFilters({ timeFilter, customDays, filter, repo: repoFilter, author: authorFilter });
  }, [timeFilter, customDays, filter, repoFilter, authorFilter]);
  const [, setTick] = useState(0);
  const [openUrl, setOpenUrl] = useState('');
  const [openError, setOpenError] = useState('');

  useEffect(() => {
    let live = true;
    let timer = 0;
    const load = async () => {
      try {
        const d = await api.dashboard();
        if (!live) return;
        setData(d);
        setError('');
        timer = window.setTimeout(load, d.syncing ? 1500 : 15000);
      } catch (e) {
        if (!live) return;
        setError((e as Error).message);
        timer = window.setTimeout(load, 15000);
      }
    };
    load();
    const clock = window.setInterval(() => setTick((t) => t + 1), 30000);
    return () => {
      live = false;
      window.clearTimeout(timer);
      window.clearInterval(clock);
    };
  }, []);

  const syncNow = async () => {
    if (data?.syncing) return;
    await api.sync().catch(() => undefined);
    setData((d) => (d ? { ...d, syncing: true } : d));
    window.setTimeout(async () => setData(await api.dashboard().catch(() => data)), 800);
  };

  const days = Math.max(1, Math.min(365, customDays || 1));
  const allPrs = data?.prs || [];
  const repoOf = (p: PrSummary) => `${p.owner}/${p.repo}`;
  const me = setup.user.replace(/^@/, '');
  // Options come from every synced PR; counts respect the other filters (time and status).
  const repoOptions = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of allPrs) m.set(repoOf(p), (m.get(repoOf(p)) || 0) + 1);
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [allPrs]);
  const authorOptions = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of allPrs) m.set(p.author, (m.get(p.author) || 0) + 1);
    return Array.from(m.entries()).sort((a, b) => Number(b[0] === me) - Number(a[0] === me) || b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [allPrs, me]);
  // A selection that is no longer in the data after a sync goes back to "all".
  useEffect(() => {
    if (!data) return;
    if (repoFilter !== 'all' && !repoOptions.some(([r]) => r === repoFilter)) setRepoFilter('all');
    if (authorFilter !== 'all' && !authorOptions.some(([a]) => a === authorFilter)) setAuthorFilter('all');
  }, [data, repoOptions, authorOptions]); // eslint-disable-line react-hooks/exhaustive-deps
  const prs = allPrs.filter((p) => (repoFilter === 'all' || repoOf(p) === repoFilter) && (authorFilter === 'all' || p.author === authorFilter));
  const filtered = repoFilter !== 'all' || authorFilter !== 'all';
  const multiOwner = new Set(setup.repos.map((r) => r.split('/')[0].toLowerCase())).size > 1;
  const inTime = (p: PrSummary) => inWindow(p.updatedAt, timeFilter, days);
  const inStatus = (p: PrSummary) => filter === 'all' || p.status === filter;
  const prsT = prs.filter(inTime);
  const prsS = prs.filter(inStatus);
  const hasDraft = prs.some((p) => p.status === 'draft');
  const rows = prs.filter((p) => inTime(p) && inStatus(p)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const highOpen = prsT.reduce((a, p) => a + (p.riskItems || []).filter((r) => !r.done && r.sev === 'high').length, 0);
  const stats: Array<[string, number, string?]> = [
    ['Open in this window', prsT.length],
    ['Needs review', prsT.filter((p) => p.status === 'needs').length],
    ['High-severity risks', highOpen, highOpen ? SEV.high[0] : undefined],
    ['Reach other repos', prsT.filter((p) => reachOf(p).repos > 0).length],
    ['CI failing', prsT.filter((p) => p.ci === 'fail').length],
  ];
  const statusChips: Array<['all' | PrSummary['status'], string]> = [['all', 'All'], ['needs', 'Needs review'], ['changes', 'Changes requested'], ['approved', 'Approved'], ...(hasDraft ? [['draft', 'Draft'] as ['draft', string]] : [])];
  const intervalLabel = (INTERVALS.find((i) => i[0] === setup.interval) || INTERVALS[1])[1].toLowerCase();
  const syncLine = data
    ? [plural(setup.repos.length, 'repository'), data.syncing ? `syncing…${data.syncStep ? ` ${data.syncStep}` : ''}` : data.lastSync ? `synced ${fmtSince(data.lastSync)}` : 'not synced yet', `refresh ${intervalLabel}`].join(DOT)
    : 'Loading…';
  const windowLabel = timeFilter === 'custom' ? `last ${plural(days, 'day')}` : (WINDOW_LABELS.find((w) => w[0] === timeFilter) || WINDOW_LABELS[1])[1].toLowerCase();

  const openByUrl = () => {
    const m = /(?:github\.[^/]+\/)?([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})(?:\/pull\/|#)(\d+)/.exec(openUrl.trim());
    if (!m) {
      setOpenError('Paste a pull request URL or owner/repo#123.');
      return;
    }
    setOpenError('');
    onOpenRef(m[1], m[2], Number(m[3]));
  };

  return (
    <div className="page">
      <div className="row" style={{ alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <div className="eyebrow wide">Review queue</div>
          <h1>Pull requests</h1>
          <p className="intro">Open a pull request to see its repository as a globe of components, colour-graded by how much each one changed and badged with open review risks. Related services and linked pull requests get globes of their own.</p>
        </div>
        <div className="usercard">
          <span className="avatar" aria-hidden="true" style={{ width: 36, height: 36 }}>{setup.user.replace('@', '').slice(0, 1).toUpperCase()}</span>
          <div style={{ maxWidth: 360 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{setup.user}{data?.sample ? ' (sample data)' : ''}</div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }} aria-live="polite">{syncLine}</div>
          </div>
          <button className="btn primary" style={{ fontSize: 13 }} onClick={syncNow} disabled={!!data?.syncing}>{data?.syncing ? 'Syncing…' : 'Sync now'}</button>
          <button className="btn" style={{ fontSize: 13 }} onClick={onSettings}>Settings</button>
        </div>
      </div>

      {error && <div className="banner warn" role="alert">{error}</div>}
      {!!data?.errors.length && (
        <div className="banner warn" role="alert">
          {data.errors.slice(0, 3).map((e) => <div key={e}>{e}</div>)}
          {data.errors.length > 3 && <div>and {plural(data.errors.length - 3, 'more problem')}</div>}
        </div>
      )}

      <div className="stats">
        {stats.map(([label, value]) => (
          <div key={label} className="stat">
            <div className="stat-label">{label}</div>
            <div className="stat-value">{data ? value : '–'}</div>
          </div>
        ))}
      </div>

      <div className="col" style={{ gap: 14 }}>
        <div className="row" style={{ alignItems: 'center', gap: 8 }}>
          <span className="chip-label">Updated</span>
          {WINDOW_LABELS.map(([id, label]) => (
            <button key={id} className={`chip${timeFilter === id ? ' on' : ''}`} style={{ padding: '0 14px' }} aria-pressed={timeFilter === id} onClick={() => setTimeFilter(id)}>
              <span>{label}</span>
              <span className="count">{prsS.filter((p) => inWindow(p.updatedAt, id, days)).length}</span>
            </button>
          ))}
          <label className={`custom${timeFilter === 'custom' ? ' on' : ''}`}>
            <span>Last</span>
            <input type="number" min={1} max={365} aria-label="Number of days" value={customDays} onChange={(e) => { setCustomDays(Number(e.target.value)); setTimeFilter('custom'); }} onFocus={() => setTimeFilter('custom')} />
            <span>days</span>
            <span className="count" style={{ fontWeight: 600, opacity: 0.85 }}>{prsS.filter((p) => inWindow(p.updatedAt, 'custom', days)).length}</span>
          </label>
        </div>
        <div className="row" style={{ alignItems: 'center', gap: 8 }}>
          <span className="chip-label">Filter</span>
          <label className="select-wrap">
            <span className="sr-only">Repository</span>
            <select className="select" value={repoFilter} onChange={(e) => setRepoFilter(e.target.value)} aria-label="Repository">
              <option value="all">All repositories ({allPrs.length})</option>
              {repoOptions.map(([r, n]) => <option key={r} value={r}>{shortRepo(r, multiOwner)} ({n})</option>)}
            </select>
          </label>
          <label className="select-wrap">
            <span className="sr-only">Author</span>
            <select className="select" value={authorFilter} onChange={(e) => setAuthorFilter(e.target.value)} aria-label="Author">
              <option value="all">All authors ({authorOptions.length})</option>
              {authorOptions.map(([a, n]) => <option key={a} value={a}>{a === me ? `Me (${a})` : a} ({n})</option>)}
            </select>
          </label>
          {filtered && <button className="btn small" onClick={() => { setRepoFilter('all'); setAuthorFilter('all'); }}>Clear filters</button>}
        </div>
        <div className="row" style={{ alignItems: 'center', gap: 8 }}>
          <span className="chip-label">Status</span>
          {statusChips.map(([id, label]) => (
            <button key={id} className={`chip${filter === id ? ' on' : ''}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              <span>{label}</span>
              <span className="count">{prsT.filter((p) => id === 'all' || p.status === id).length}</span>
            </button>
          ))}
        </div>

        <div className="table-wrap">
          <table className="t" style={{ minWidth: 1120 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: '26%' }}>Pull request</th>
                <th scope="col" style={{ width: '11%' }}>Repository</th>
                <th scope="col" style={{ width: '8%' }}>Author</th>
                <th scope="col" style={{ width: '12%' }}>Status</th>
                <th scope="col" style={{ width: '8%' }}>CI</th>
                <th scope="col" style={{ width: '10%' }}>Changes</th>
                <th scope="col" style={{ width: '8%' }}>Risks</th>
                <th scope="col" style={{ width: '8%' }}>Reach</th>
                <th scope="col" style={{ width: '6%' }}>Updated</th>
                <th scope="col" style={{ width: '3%' }}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const reach = reachOf(p);
                const reachText = !reach.known
                  ? data?.syncing ? 'Checking…' : setup.discover ? 'Not checked' : 'Discovery off'
                  : reach.repos ? plural(reach.repos, 'repo') + (reach.linked ? `, ${plural(reach.linked, 'linked PR')}` : '') : 'This repo only';
                const sub = [`#${p.number}`, p.branch, `opened ${fmtAgo(p.createdAt)}`, p.linked.length ? `linked to ${p.linked.map((l) => `${shortRepo(l.repo, multiOwner)}#${l.number}`).join(', ')}` : null].filter(Boolean).join(DOT);
                const [sbg, sfg] = T.status[p.status];
                const [cdot, cfg] = T.ci[p.ci];
                const rb = riskBadge(p.riskItems);
                return (
                  <tr key={p.id}>
                    <td>
                      <button className="pr-title" onClick={() => onOpen(p)}>{p.title}</button>
                      <div className="pr-sub">{sub}</div>
                    </td>
                    <td className="mono" style={{ fontSize: 13, fontWeight: 500, color: 'var(--body)' }} title={`${p.owner}/${p.repo}`}>{shortRepo(`${p.owner}/${p.repo}`, multiOwner)}</td>
                    <td style={{ fontSize: 14, color: 'var(--body)' }}>{p.author}</td>
                    <td><span className="badge" style={{ background: sbg, color: sfg }}>{STATUS_LABEL[p.status]}</span></td>
                    <td>
                      <span className="ci" style={{ color: cfg }}><span className="ci-dot" style={{ background: cdot }} /><span>{CI_LABEL[p.ci]}</span></span>
                    </td>
                    <td>
                      <div className="mono" style={{ display: 'flex', gap: 8, fontSize: 13, fontWeight: 600 }}>
                        <span className="plus">+{p.additions}</span>
                        <span className="minus">{MINUS}{p.deletions}</span>
                      </div>
                      <div style={{ marginTop: 3, fontSize: 12, color: 'var(--muted)' }}>{plural(p.changedFiles, 'component')}</div>
                    </td>
                    <td>
                      <span className="ci" style={{ fontWeight: 600, color: rb ? 'var(--text)' : 'var(--muted)' }}>
                        <span className="ci-dot" style={{ background: rb ? rb.color : 'var(--bd2)' }} />
                        <span>{p.riskItems === null ? '\u2013' : rb ? `${rb.n} open${DOT}${SEV[rb.top][1].toLowerCase()}` : 'none'}</span>
                      </span>
                    </td>
                    <td style={{ fontSize: 13, color: reach.repos ? 'var(--reachFg)' : 'var(--muted)' }}>{reachText}</td>
                    <td style={{ fontSize: 13, color: 'var(--muted)' }}>{fmtAgo(p.updatedAt)}</td>
                    <td><button className="btn primary" onClick={() => onOpen(p)} style={{ padding: '0 16px' }}>Review</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {data && !rows.length && (
            <div className="empty">
              {prs.length
                ? 'No pull requests were updated in this window. Try a wider window or another status.'
                : filtered && allPrs.length
                  ? 'No pull requests match these filters.'
                  : data.syncing ? 'Fetching pull requests…' : 'No open pull requests in the watched repositories.'}
              {filtered && <> <button className="link-btn" style={{ minHeight: 0, fontSize: 14 }} onClick={() => { setRepoFilter('all'); setAuthorFilter('all'); }}>Clear filters</button></>}
            </div>
          )}
          {!data && <div className="empty">Loading pull requests&hellip;</div>}
        </div>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div className="foot">
            Showing {plural(rows.length, 'pull request')} updated {windowLabel}
            {repoFilter !== 'all' ? ` in ${shortRepo(repoFilter, multiOwner)}` : ` across ${plural(setup.repos.length, 'watched repository')}`}
            {authorFilter !== 'all' ? ` by ${authorFilter === me ? 'you' : authorFilter}` : ''}.
            {data?.sample ? ' Sample data: connect GitHub from Settings to review real pull requests.' : data && setup.discover ? ` ${plural(data.links, 'cross-service link')} found.` : ''}
          </div>
          {!data?.sample && (
            <div className="open-form">
              <input className="input mono" style={{ minWidth: 260, fontSize: 13 }} aria-label="Open any pull request by URL" placeholder="Open a PR: owner/repo#123 or URL" value={openUrl} onChange={(e) => setOpenUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && openByUrl()} />
              <button className="btn" onClick={openByUrl}>Open</button>
            </div>
          )}
        </div>
        {openError && <div className="error" role="alert">{openError}</div>}
      </div>
    </div>
  );
}
