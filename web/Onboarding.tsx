// First-run setup (and Settings): connect GitHub, choose repositories, sync preferences.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { AuthVia, DeviceStart, IntervalId, RepoChoice, RepoOwner, Session, Setup, WindowId } from '../shared/types';
import { api, type Auth } from './api';
import { DOT, INTERVALS, WINDOW_LABELS, fmtAgo, plural } from './util';

const PERMS = [
  'Pull requests: read. Lists open PRs, descriptions, reviews, review comments, CI status and the “Depends on” links between them.',
  'Contents: read. Reads the default branch to build each repository’s component graph and diff it against the PR branch.',
  'Organization membership: read. Lists the repositories you can watch.',
];

const VIA_LABEL: Record<AuthVia, string> = {
  env: 'via GITHUB_TOKEN on the server',
  gh: 'via the GitHub CLI on this machine',
  token: 'via personal access token',
  device: 'via GitHub sign-in',
  sample: 'with sample data',
};

function Check() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="var(--plus)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none', marginTop: 2 }}>
      <path d="M3.5 9.5 7 13l7.5-8" />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="currentColor">
      <path d="M9 1.5a7.5 7.5 0 0 0-2.37 14.61c.37.07.51-.16.51-.36v-1.27c-2.09.45-2.53-1-2.53-1-.34-.87-.83-1.1-.83-1.1-.68-.47.05-.46.05-.46.75.05 1.15.78 1.15.78.67 1.15 1.76.82 2.19.63.07-.49.26-.82.48-1-1.67-.19-3.42-.84-3.42-3.71 0-.82.29-1.49.77-2.01-.08-.19-.33-.95.07-1.98 0 0 .63-.2 2.06.77a7.1 7.1 0 0 1 3.75 0c1.43-.97 2.06-.77 2.06-.77.4 1.03.15 1.79.07 1.98.48.52.77 1.19.77 2.01 0 2.88-1.75 3.51-3.43 3.7.27.23.51.69.51 1.39v2.06c0 .2.14.44.52.36A7.5 7.5 0 0 0 9 1.5Z" />
    </svg>
  );
}

const keyOfOwner = (o: RepoOwner | undefined) => (o ? `${o.kind}:${o.login}` : '');

interface Props {
  session: Session;
  onDone: (setup: Setup) => void;
  onDisconnected: () => void;
}

export function Onboarding({ session, onDone, onDisconnected }: Props) {
  const existing = session.setup;
  const [step, setStep] = useState(1);
  const [auth, setAuth] = useState<Auth | null>(existing && session.connected ? { user: session.user || existing.user, via: existing.via } : null);
  const [usePat, setUsePat] = useState(false);
  const [token, setToken] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [device, setDevice] = useState<DeviceStart | null>(null);
  const [owners, setOwners] = useState<RepoOwner[] | null>(null);
  const [ownersError, setOwnersError] = useState('');
  const [ownerKey, setOwnerKey] = useState('');
  const [pages, setPages] = useState<Record<string, { repos: RepoChoice[]; next: string | null; total: number | null; loading: boolean; error?: string; counted?: boolean }>>({});
  const [extraRepos, setExtraRepos] = useState<RepoChoice[]>([]);
  const loading = useRef(new Set<string>());
  const [repoError, setRepoError] = useState('');
  const [watch, setWatch] = useState<Set<string>>(new Set(existing?.repos || []));
  const [filter, setFilter] = useState('');
  const [extra, setExtra] = useState('');
  const [discover, setDiscover] = useState(existing?.discover ?? true);
  const [interval, setIntervalPref] = useState<IntervalId>(existing?.interval || '5m');
  const [windowPref, setWindowPref] = useState<WindowId>(existing?.window || 'week');
  const [related, setRelated] = useState(existing?.related ?? true);
  const [summarize, setSummarize] = useState(existing?.summarize ?? true);
  const pollRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (pollRef.current) window.clearTimeout(pollRef.current);
  }, []);

  // Step 2: the accounts and organizations this connection can see.
  useEffect(() => {
    if (step !== 2 || !auth) return;
    let live = true;
    setOwners(null);
    setOwnersError('');
    setPages({});
    loading.current.clear();
    api
      .owners(auth.via)
      .then((list) => {
        if (!live) return;
        setOwners(list);
        const firstOrg = list.find((o) => o.kind === 'org' && !o.error);
        setOwnerKey(watch.size ? 'selected' : keyOfOwner(firstOrg || list[0]));
      })
      .catch((e: Error) => live && setOwnersError(e.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, auth]);

  // An owner's repositories load a page at a time, continuing in the background until all are in.
  useEffect(() => {
    if (!auth || !owners || ownerKey === 'selected' || !ownerKey) return;
    const owner = owners.find((o) => keyOfOwner(o) === ownerKey);
    if (!owner || owner.error || loading.current.has(ownerKey) || pages[ownerKey]) return;
    loading.current.add(ownerKey);
    const key = ownerKey;
    (async () => {
      const all: string[] = [];
      const byPushed = (x: RepoChoice, y: RepoChoice) => (y.pushedAt || '').localeCompare(x.pushedAt || '');
      setPages((p) => ({ ...p, [key]: { repos: [], next: null, total: owner.repos, loading: true } }));
      // Pages load four at a time; the list fills in as they arrive.
      const pageCount = Math.max(1, Math.ceil((owner.repos ?? 100) / 100));
      let nextPage = 1;
      let failed: string | undefined;
      const worker = async () => {
        while (nextPage <= pageCount && !failed) {
          const n = nextPage++;
          try {
            const page = await api.repos(auth.via, owner, n);
            if (page.error) failed = page.error;
            all.push(...page.repos.map((r) => r.name));
            setPages((p) => {
              const cur = p[key] || { repos: [], next: null, total: owner.repos, loading: true };
              return { ...p, [key]: { ...cur, repos: [...cur.repos, ...page.repos].sort(byPushed), error: failed } };
            });
          } catch (e) {
            failed = (e as Error).message;
          }
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      setPages((p) => ({ ...p, [key]: { ...(p[key] || { repos: [], next: null, total: null }), loading: false, error: failed } }));
      // Exact open pull request counts, 50 repositories per request, four requests at a time.
      const chunks: string[][] = [];
      for (let i = 0; i < all.length; i += 50) chunks.push(all.slice(i, i + 50));
      let nextChunk = 0;
      const counter = async () => {
        while (nextChunk < chunks.length) {
          const counts = await api.openPrs(auth.via, chunks[nextChunk++]).catch(() => ({} as Record<string, number>));
          setPages((p) => {
            const cur = p[key];
            if (!cur) return p;
            return { ...p, [key]: { ...cur, repos: cur.repos.map((r) => (counts[r.name] !== undefined ? { ...r, openPrs: counts[r.name] } : r)) } };
          });
        }
      };
      await Promise.all([counter(), counter(), counter(), counter()]);
      setPages((p) => (p[key] ? { ...p, [key]: { ...p[key], counted: true } } : p));
      // Sample data starts with every repository picked.
      if (auth.via === 'sample' && !existing) setWatch((w) => (w.size ? w : new Set(all)));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerKey, owners, auth]);

  const continueWithGitHub = async () => {
    setBusy(true);
    setNote('');
    try {
      const r = await api.connect('github');
      if ('device' in r) {
        const d = await api.deviceStart();
        setDevice(d);
        const poll = async () => {
          const p = await api.devicePoll().catch((e: Error) => ({ status: 'error' as const, error: e.message }));
          if (p.status === 'pending') pollRef.current = window.setTimeout(poll, Math.max(5, d.interval) * 1000);
          else if (p.status === 'done') {
            setDevice(null);
            setAuth({ user: p.user, via: p.via });
          } else {
            setDevice(null);
            setNote(p.error);
          }
        };
        pollRef.current = window.setTimeout(poll, Math.max(5, d.interval) * 1000);
      } else setAuth(r);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (token.trim().length < 8) {
      setNote('Paste a token first.');
      return;
    }
    setBusy(true);
    setNote('');
    try {
      setAuth(await api.token(token.trim()));
      setToken('');
      setUsePat(false);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sample = async () => {
    setAuth(await api.connect('sample').then((r) => r as Auth));
    setWatch(new Set());
    setStep(2);
  };

  const disconnect = async () => {
    await api.disconnect();
    setAuth(null);
    setWatch(new Set());
    onDisconnected();
  };

  const finish = async () => {
    if (!auth) return;
    setBusy(true);
    setNote('');
    try {
      const saved = await api.saveSetup({ user: auth.user, via: auth.via, repos: Array.from(watch), discover, interval, window: windowPref, related, summarize, connectedAt: existing?.connectedAt });
      onDone(saved);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Everything loaded so far, by name, so the Selected view can show details.
  const known = useMemo(() => {
    const m = new Map<string, RepoChoice>();
    for (const pg of Object.values(pages)) for (const r of pg.repos) m.set(r.name, r);
    for (const r of extraRepos) if (!m.has(r.name)) m.set(r.name, r);
    return m;
  }, [pages, extraRepos]);
  const current = ownerKey === 'selected' ? null : pages[ownerKey];
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = ownerKey === 'selected'
      ? Array.from(watch).sort().map((name) => known.get(name) || { name, language: null, pushedAt: null, openPrs: 0, isPrivate: false })
      : current?.repos || [];
    return list.filter((r) => !f || r.name.toLowerCase().includes(f));
  }, [ownerKey, current, watch, known, filter]);

  const toggle = (name: string) => {
    const next = new Set(watch);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setWatch(next);
  };

  const addExtra = () => {
    const name = extra.trim().replace(/^https?:\/\/[^/]+\//, '').replace(/\/$/, '');
    if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(name)) {
      setRepoError('Type a repository as owner/name.');
      return;
    }
    setRepoError('');
    if (!known.has(name)) setExtraRepos([...extraRepos, { name, language: null, pushedAt: null, openPrs: 0, isPrivate: false }]);
    setWatch(new Set([...watch, name]));
    setExtra('');
    setOwnerKey('selected');
  };

  const how = session.methods.env ? 'Uses the GITHUB_TOKEN set for the server.' : session.methods.gh ? 'Uses your GitHub CLI login on this machine.' : session.methods.device ? 'Opens GitHub’s device sign-in.' : 'Needs `gh auth login` on this machine, GITHUB_TOKEN for the server, or a token below.';
  const steps: Array<[number, string]> = [[1, 'Connect'], [2, 'Repositories'], [3, 'Sync']];
  const count = plural(watch.size, 'repository');

  return (
    <div className={`onboard${step === 2 ? ' wide' : ''}`}>
      <div className="steps" aria-label="Setup steps">
        {steps.map(([n, label]) => (
          <div key={n} className={`step${step === n ? ' cur' : ''}${step > n ? ' done' : ''}`} aria-current={step === n ? 'step' : undefined}>
            <span className="step-n">{n}</span>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <div className="ob-card">
        {step === 1 && (
          <>
            <div>
              <div className="eyebrow wide">Step 1 of 3</div>
              <h1>Connect GitHub</h1>
              <p className="lead">pulleeyy keeps an eye on your open pull requests and reads each repository&rsquo;s default branch to build the component globes. It keeps the dashboard current on its own once connected.</p>
            </div>
            <div className="perms">
              <div className="eyebrow">Access requested</div>
              {PERMS.map((p) => (
                <div key={p} className="perm">
                  <Check />
                  <span>{p}</span>
                </div>
              ))}
              <div className="note">Read-only. Nothing is written back to GitHub.</div>
            </div>

            {!auth && (
              <div className="col" style={{ gap: 12 }}>
                <button className="btn primary big" onClick={continueWithGitHub} disabled={busy || !!device}>
                  <GitHubMark />
                  <span>Continue with GitHub</span>
                </button>
                <div className="note">{how}</div>
                {device && (
                  <div className="device" role="status">
                    <div className="note">
                      Open <a href={device.verificationUri} target="_blank" rel="noreferrer">{device.verificationUri}</a> and enter this code:
                    </div>
                    <div className="device-code">{device.userCode}</div>
                    <div className="note">Waiting for GitHub&hellip;</div>
                  </div>
                )}
                <button className="link-btn" onClick={() => { setUsePat(!usePat); setNote(''); }}>
                  {usePat ? 'Use GitHub sign-in instead' : 'Use a personal access token instead'}
                </button>
                {usePat && (
                  <div className="pat">
                    <label htmlFor="gh-token" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Personal access token</label>
                    <div className="row" style={{ gap: 8 }}>
                      <input id="gh-token" className="input mono" style={{ flex: '1 1 260px' }} type="password" autoComplete="off" placeholder="github_pat_…" value={token} onChange={(e) => { setToken(e.target.value); setNote(''); }} onKeyDown={(e) => e.key === 'Enter' && verify()} />
                      <button className="btn" style={{ fontWeight: 600 }} onClick={verify} disabled={busy}>Verify token</button>
                    </div>
                    <div className="note">A fine-grained token with Pull requests: read and Contents: read on the repositories you want to watch. It is stored only in {session.dataDir} on this machine and sent only to GitHub.</div>
                  </div>
                )}
                {note && <div className="error" role="alert">{note}</div>}
                <button className="link-btn" onClick={sample}>Explore with sample data instead</button>
              </div>
            )}

            {auth && (
              <div className="authed">
                <span className="avatar" aria-hidden="true" style={{ width: 40, height: 40, fontSize: 15 }}>{auth.user.replace('@', '').slice(0, 1).toUpperCase()}</span>
                <div style={{ flex: '1 1 200px' }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>Authorized as {auth.user}</div>
                  <div className="note">{VIA_LABEL[auth.via]}</div>
                </div>
                <button className="btn" onClick={() => { setAuth(null); setNote(''); }}>Change account</button>
              </div>
            )}

            <div className="ob-foot">
              {existing ? <button className="btn danger" onClick={disconnect}>Disconnect</button> : <span />}
              {auth && <button className="btn primary" style={{ padding: '0 20px' }} onClick={() => setStep(2)}>Choose repositories</button>}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div>
              <div className="eyebrow wide">Step 2 of 3</div>
              <h1>Choose repositories</h1>
              <p className="lead">Pull requests from these repositories appear on the dashboard. Watching a service&rsquo;s neighbours lets a review show their globes when a change reaches them.</p>
            </div>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div className="note">{count} selected</div>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn small" disabled={!shown.length} onClick={() => setWatch(new Set([...watch, ...shown.map((r) => r.name)]))}>Select all{filter ? ' matching' : ''}</button>
                <button className="btn small" disabled={!watch.size} onClick={() => setWatch(new Set())}>Clear</button>
              </div>
            </div>
            {ownersError && <div className="error" role="alert">{ownersError}</div>}
            {!owners && !ownersError && <div className="row" style={{ gap: 10, alignItems: 'center' }}><span className="spinner" /><span className="note">Loading your organizations&hellip;</span></div>}
            {owners && (
              <div className="picker">
                <div className="owners" role="group" aria-label="Accounts and organizations">
                  {watch.size > 0 && (
                    <button className={`owner${ownerKey === 'selected' ? ' on' : ''}`} aria-pressed={ownerKey === 'selected'} onClick={() => setOwnerKey('selected')}>
                      <span className="owner-avatar" aria-hidden="true">{'\u2713'}</span>
                      <span className="owner-text"><span className="owner-name">Selected</span><span className="owner-meta">{count}</span></span>
                    </button>
                  )}
                  {owners.map((o) => {
                    const key = keyOfOwner(o);
                    const picked = Array.from(watch).filter((r) => (o.kind === 'shared' ? !owners.some((x) => x.kind !== 'shared' && r.startsWith(`${x.login}/`)) && !r.startsWith(`${o.login}/`) : r.toLowerCase().startsWith(`${o.login.toLowerCase()}/`))).length;
                    return (
                      <button key={key} className={`owner${ownerKey === key ? ' on' : ''}`} aria-pressed={ownerKey === key} onClick={() => setOwnerKey(key)} title={o.error || undefined}>
                        <span className="owner-avatar" aria-hidden="true">{o.login.slice(0, 1).toUpperCase()}</span>
                        <span className="owner-text">
                          <span className="owner-name">{o.kind === 'shared' ? 'Shared with you' : o.login}</span>
                          <span className="owner-meta">{[o.kind === 'user' ? 'Your account' : o.kind === 'org' ? 'Organization' : null, o.error ? 'cannot list' : o.repos !== null ? plural(o.repos, 'repo') : null].filter(Boolean).join(DOT)}</span>
                        </span>
                        {picked > 0 && <span className="owner-count" aria-label={`${picked} selected`}>{picked}</span>}
                      </button>
                    );
                  })}
                </div>
                <div className="repos-pane">
                  <input className="input" aria-label="Filter repositories" placeholder={ownerKey === 'selected' ? 'Filter selected repositories' : 'Filter repositories'} value={filter} onChange={(e) => setFilter(e.target.value)} />
                  {(() => {
                    const owner = owners.find((o) => keyOfOwner(o) === ownerKey);
                    if (owner?.error) return <div className="error" role="alert">{owner.error}</div>;
                    if (current?.error) return <div className="error" role="alert">{current.error}</div>;
                    if (ownerKey === 'selected') return <div className="note">{plural(watch.size, 'repository')} selected across all owners.</div>;
                    if (!current) return null;
                    return (
                      <div className="row note" style={{ alignItems: 'center', gap: 8 }} aria-live="polite">
                        {current.loading && <span className="spinner" style={{ width: 14, height: 14 }} />}
                        <span>{current.loading ? `Loaded ${current.repos.length.toLocaleString()} of ${(current.total ?? current.repos.length).toLocaleString()}\u2026` : `${plural(current.repos.length, 'repository')}${current.total && current.total > current.repos.length ? ` (${current.total - current.repos.length} archived hidden)` : ''}`}{filter ? `${DOT}${shown.length.toLocaleString()} match` : ''}</span>
                      </div>
                    );
                  })()}
                  <div className="repo-list">
                    {shown.map((r) => {
                      const on = watch.has(r.name);
                      const counted = auth?.via === 'sample' || !!current?.counted || ownerKey === 'selected';
                      const meta = [
                        r.components !== undefined ? plural(r.components, 'component') : r.language,
                        r.openPrs ? plural(r.openPrs, 'open pull request') : counted && ownerKey !== 'selected' ? 'no open pull requests' : null,
                        r.pushedAt ? `pushed ${fmtAgo(r.pushedAt)}` : null,
                        r.isPrivate ? 'private' : null,
                      ].filter(Boolean).join(DOT);
                      return (
                        <label key={r.name} className={`repo-row${on ? ' on' : ''}`}>
                          <input type="checkbox" checked={on} onChange={() => toggle(r.name)} />
                          <span style={{ flex: '1 1 auto', minWidth: 0 }}>
                            <span className="mono" style={{ display: 'block', fontWeight: 600, fontSize: 14, color: 'var(--text)', overflowWrap: 'anywhere' }}>{r.name}</span>
                            <span className="note" style={{ display: 'block', fontSize: 12 }}>{meta}</span>
                          </span>
                        </label>
                      );
                    })}
                    {!shown.length && current && !current.loading && !current.error && <div className="note" style={{ padding: 8 }}>{filter ? 'No repositories match.' : 'No repositories here.'}</div>}
                  </div>
                </div>
              </div>
            )}
            {auth?.via !== 'sample' && (
              <div className="row" style={{ gap: 8 }}>
                <input className="input mono" style={{ flex: '1 1 240px' }} aria-label="Add a repository by name" placeholder="Or type any repository: owner/name" value={extra} onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addExtra()} />
                <button className="btn" onClick={addExtra}>Add repository</button>
              </div>
            )}
            {repoError && <div className="error" role="alert">{repoError}</div>}
            <label className="check">
              <input type="checkbox" checked={discover} onChange={() => setDiscover(!discover)} />
              <span><span style={{ fontWeight: 600, color: 'var(--text)' }}>Discover cross-service links.</span> Read OpenAPI specs, event schemas and package manifests on the default branch to map which services call which, and follow &ldquo;Depends on&rdquo; references between pull requests.</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={summarize} onChange={() => setSummarize(!summarize)} />
              <span><span style={{ fontWeight: 600, color: 'var(--text)' }}>Summarize review comments into risks.</span> Each reviewer or agent comment becomes one severity-rated line pinned to the component and symbol it is about.</span>
            </label>
            <div className="ob-foot">
              <button className="btn" onClick={() => setStep(1)}>Back</button>
              {watch.size ? <button className="btn primary" style={{ padding: '0 20px' }} onClick={() => setStep(3)}>Sync preferences</button> : <span className="note" style={{ alignSelf: 'center' }}>Pick at least one repository to continue.</span>}
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <div>
              <div className="eyebrow wide">Step 3 of 3</div>
              <h1>Sync preferences</h1>
              <p className="lead">How often to poll GitHub, and what the dashboard shows when it opens. You can change these later from Settings.</p>
            </div>
            <div className="col" style={{ gap: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Auto-refresh</div>
              <div className="row" style={{ gap: 8 }}>
                {INTERVALS.map(([id, label]) => (
                  <button key={id} className={`chip${interval === id ? ' on' : ''}`} aria-pressed={interval === id} onClick={() => setIntervalPref(id as IntervalId)}>{label}</button>
                ))}
              </div>
            </div>
            <div className="col" style={{ gap: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Default time window</div>
              <div className="row" style={{ gap: 8 }}>
                {WINDOW_LABELS.map(([id, label]) => (
                  <button key={id} className={`chip${windowPref === id ? ' on' : ''}`} aria-pressed={windowPref === id} onClick={() => setWindowPref(id)}>{label}</button>
                ))}
              </div>
            </div>
            <label className="check">
              <input type="checkbox" checked={related} onChange={() => setRelated(!related)} />
              <span><span style={{ fontWeight: 600, color: 'var(--text)' }}>Show related service globes by default</span> when a pull request reaches other services or has linked pull requests.</span>
            </label>
            {note && <div className="error" role="alert">{note}</div>}
            <div className="ob-foot">
              <button className="btn" onClick={() => setStep(2)}>Back</button>
              <button className="btn primary" style={{ padding: '0 20px' }} onClick={finish} disabled={busy}>{existing ? 'Save and return' : 'Start watching'} {count}</button>
            </div>
          </>
        )}
      </div>
      <p className="note" style={{ margin: 0 }}>pulleeyy runs on your machine. It keeps its settings{auth?.via === 'token' ? ' and your token' : ''} in {session.dataDir} and only talks to GitHub.</p>
    </div>
  );
}
