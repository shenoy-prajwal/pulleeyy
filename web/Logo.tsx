// The pulleeyy mark and wordmark, from the brand logo set.
//
// The mark is the Cluster: a ring with three linked components inside. The changed
// one is lit orange at the top, and the two below are the eyes. From 24 px up the
// links are drawn; below 24 px only the ring and the three dots remain. The ring and
// links take the theme's accent colour, as in the app header design.

const CHANGE = '#F97316';
const AMBER = '#FBBF24';
const SKY = '#38BDF8';

export function Mark({ size = 24, accent = 'var(--accent)' }: { size?: number; accent?: string }) {
  if (size < 24) {
    return (
      <svg aria-hidden="true" width={size} height={size} viewBox="0 0 64 64" style={{ flex: 'none' }}>
        <circle cx="32" cy="32" r="25" fill="none" stroke={accent} strokeWidth="6" />
        <circle cx="32" cy="19" r="8.5" fill={CHANGE} />
        <circle cx="19" cy="42" r="7" fill={AMBER} />
        <circle cx="45" cy="42" r="7" fill={SKY} />
      </svg>
    );
  }
  // Up to 40 px the strokes and nodes are a little heavier so the mark holds at header size.
  const header = size < 40;
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 64 64" style={{ flex: 'none' }}>
      <circle cx="32" cy="32" r="26" fill="none" stroke={accent} strokeWidth={header ? 4 : 3.5} />
      <path d="M32 17 L18 42 L46 42 Z" fill="none" stroke={accent} strokeWidth={header ? 2.5 : 2} strokeOpacity="0.5" strokeLinejoin="round" />
      {!header && <circle cx="32" cy="17" r="9.5" fill="none" stroke={CHANGE} strokeWidth="1.5" strokeOpacity="0.45" />}
      <circle cx="32" cy="17" r={header ? 7 : 6} fill={CHANGE} />
      <circle cx="18" cy="42" r={header ? 5.5 : 4.8} fill={AMBER} />
      <circle cx="46" cy="42" r={header ? 5.5 : 4.8} fill={SKY} />
    </svg>
  );
}

// Always lowercase; the double "ee" is the eyes, set in the accent colour.
export function Wordmark({ accent = 'var(--accent)' }: { accent?: string }) {
  return (
    <span className="wordmark">
      pull<span style={{ color: accent }}>ee</span>yy
    </span>
  );
}
