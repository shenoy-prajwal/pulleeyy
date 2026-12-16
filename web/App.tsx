// App shell: header with appearance settings, and the boot / onboarding / dashboard / review views.
// Routes live in the URL hash: #/ (dashboard), #/settings, #/review/:owner/:repo/:number.

import { useCallback, useEffect, useState } from 'react';
import type { LinkedPr, PrSummary, Session, Setup } from '../shared/types';
import { api } from './api';
import { Dashboard } from './Dashboard';
import { Onboarding } from './Onboarding';
import { Review } from './Review';
import { BACKGROUNDS, THEMES, cssVars, loadAppearance, saveAppearance } from './theme';
import { Mark, Wordmark } from './Logo';

type Route = { view: 'dash' } | { view: 'settings' } | { view: 'review'; owner: string; repo: string; number: number };

function parseHash(): Route {
  const h = window.location.hash.replace(/^#\/?/, '');
  const m = /^review\/([^/]+)\/([^/]+)\/(\d+)/.exec(h);
  if (m) return { view: 'review', owner: decodeURIComponent(m[1]), repo: decodeURIComponent(m[2]), number: Number(m[3]) };
  if (h.startsWith('settings')) return { view: 'settings' };
  return { view: 'dash' };
}

const go = (hash: string) => {
  if (window.location.hash !== hash) window.location.hash = hash;
};

export function App() {
  const [appearance, setAppearance] = useState(loadAppearance());
  const [showAppearance, setShowAppearance] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [bootError, setBootError] = useState('');
  const [route, setRoute] = useState<Route>(parseHash());
  const [trail, setTrail] = useState<Array<{ owner: string; repo: string; number: number }>>([]);

  const T = THEMES[appearance.theme] || THEMES.light;
  const G = BACKGROUNDS[appearance.bg] || BACKGROUNDS.space;

  const loadSession = useCallback(() => {
    api.session().then(setSession).catch((e: Error) => setBootError(e.message));
  }, []);

  useEffect(() => {
    loadSession();
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [loadSession]);

  useEffect(() => {
    document.body.style.background = T.ground;
  }, [T]);

  const pick = (theme: string, bg: string) => {
    saveAppearance(theme, bg);
    setAppearance({ theme, bg });
  };

  const openReview = (owner: string, repo: string, number: number, keepTrail = false) => {
    if (!keepTrail) setTrail([]);
    setShowAppearance(false);
    go(`#/review/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}`);
    window.scrollTo(0, 0);
  };

  const needsSetup = !session?.setup || !session.connected;
  const view = !session ? 'boot' : route.view === 'settings' || needsSetup ? 'onboard' : route.view;

  return (
    <div className="app" style={cssVars(T, G) as React.CSSProperties}>
      <header className="topbar">
        <div className="topbar-in">
          <button className="brand" onClick={() => { setTrail([]); go('#/'); }} aria-label="pulleeyy, back to the review queue">
            <Mark size={24} />
            <Wordmark />
          </button>
          <button className="btn" style={{ padding: '0 14px 0 12px' }} aria-expanded={showAppearance} onClick={() => setShowAppearance(!showAppearance)}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 1.8a6.2 6.2 0 1 0 0 12.4h.9a1.5 1.5 0 0 0 1.1-2.5 1.5 1.5 0 0 1 1.1-2.5h1.3A2.1 2.1 0 0 0 14.5 7 6.2 6.2 0 0 0 8 1.8Z" /><circle cx="5" cy="7" r="0.9" fill="currentColor" /><circle cx="7.5" cy="4.6" r="0.9" fill="currentColor" /><circle cx="10.8" cy="5.2" r="0.9" fill="currentColor" /></svg>
            <span>{showAppearance ? 'Done' : 'Appearance'}</span>
          </button>
        </div>
        {showAppearance && (
          <div className="appearance">
            <div className="col" style={{ gap: 10 }}>
              <div className="eyebrow">Theme</div>
              <div className="row" style={{ gap: 8 }}>
                {Object.entries(THEMES).map(([k, t]) => (
                  <button key={k} className={`swatch-btn${appearance.theme === k ? ' on' : ''}`} aria-pressed={appearance.theme === k} onClick={() => pick(k, appearance.bg)}>
                    <span aria-hidden="true" className="swatch" style={{ background: t.ground, borderColor: t.line, alignItems: 'flex-end', justifyContent: 'center' }}>
                      <span style={{ width: 20, height: 13, borderRadius: '3px 3px 0 0', background: t.card, border: `1px solid ${t.line}`, borderBottom: 0 }} />
                    </span>
                    <span>{t.name}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="col" style={{ gap: 10 }}>
              <div className="eyebrow">Globe background</div>
              <div className="row" style={{ gap: 8 }}>
                {Object.entries(BACKGROUNDS).map(([k, b]) => (
                  <button key={k} className={`swatch-btn${appearance.bg === k ? ' on' : ''}`} aria-pressed={appearance.bg === k} onClick={() => pick(appearance.theme, k)}>
                    <span aria-hidden="true" className="swatch" style={{ background: b.panel, borderColor: b.line, alignItems: 'center', justifyContent: 'center' }}>
                      <span style={{ width: 20, height: 20, borderRadius: '50%', background: `radial-gradient(circle at 36% 30%, ${b.s1} 0%, ${b.s2} 55%, ${b.s3} 100%)` }} />
                    </span>
                    <span>{b.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </header>

      {view === 'boot' && (
        <div className="onboard" style={{ padding: '64px 32px', fontSize: 14, color: 'var(--muted)' }}>
          {bootError ? <span className="error">Could not reach the pulleeyy server: {bootError}</span> : 'Starting pulleeyy…'}
        </div>
      )}

      {view === 'onboard' && session && (
        <Onboarding
          key={session.setup ? 'settings' : 'new'}
          session={session}
          onDone={(setup: Setup) => {
            setSession({ ...session, setup, connected: true, user: setup.user, via: setup.via });
            go('#/');
            setRoute({ view: 'dash' });
          }}
          onDisconnected={() => {
            setSession({ ...session, setup: null, connected: false, user: null, via: null });
          }}
        />
      )}

      {view === 'dash' && session?.setup && (
        <Dashboard
          key={JSON.stringify(session.setup)}
          setup={session.setup}
          theme={T}
          onOpen={(p: PrSummary) => openReview(p.owner, p.repo, p.number)}
          onOpenRef={(o, r, n) => openReview(o, r, n)}
          onSettings={() => go('#/settings')}
        />
      )}

      {view === 'review' && route.view === 'review' && session?.setup && (
        <Review
          key={`${route.owner}/${route.repo}#${route.number}`}
          owner={route.owner}
          repo={route.repo}
          number={route.number}
          theme={T}
          bg={G}
          relatedDefault={session.setup.related}
          summarize={session.setup.summarize !== false}
          trailLabel={trail.length ? `Back to ${trail[trail.length - 1].repo} #${trail[trail.length - 1].number}` : null}
          onBack={() => { setTrail([]); go('#/'); }}
          onBackPr={() => {
            const t = trail.slice();
            const prev = t.pop();
            setTrail(t);
            if (prev) openReview(prev.owner, prev.repo, prev.number, true);
          }}
          onOpenLinked={(lp: LinkedPr) => {
            setTrail([...trail, { owner: route.owner, repo: route.repo, number: route.number }]);
            openReview(lp.owner, lp.repo, lp.number, true);
          }}
        />
      )}
    </div>
  );
}
