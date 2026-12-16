import type { WindowId } from '../shared/types';

export const MINUS = '−';
export const DOT = ' · ';
export const ARROW = '→';

export const plural = (n: number, w: string) => {
  const word = n === 1 ? w : w.endsWith('y') && !/[aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`;
  return `${n.toLocaleString()} ${word}`;
};

const HOUR = 3600_000;
const DAY = 86_400_000;

export function fmtAgo(iso: string | number, now = Date.now()): string {
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  const h = (now - t) / HOUR;
  if (h < 1) return 'just now';
  if (h < 24) return `${Math.round(h)}h ago`;
  const d = Math.floor(h / 24);
  if (d < 14) return `${d}d ago`;
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function fmtSince(ms: number, now = Date.now()): string {
  const m = Math.floor((now - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export const WINDOW_LABELS: Array<[WindowId, string]> = [
  ['today', 'Today'],
  ['week', 'This week'],
  ['lastWeek', 'Last week'],
  ['month', 'This month'],
  ['lastMonth', 'Last month'],
  ['all', 'All time'],
];

/** Whether a timestamp falls in a named window (weeks start on Monday) or the last N days. */
export function inWindow(iso: string, id: WindowId | 'custom', customDays: number, nowDate = new Date()): boolean {
  const t = Date.parse(iso);
  const now = nowDate.getTime();
  const sod = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
  const sow = sod - ((nowDate.getDay() + 6) % 7) * DAY;
  const som = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
  const solm = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1).getTime();
  switch (id) {
    case 'custom':
      return t >= now - customDays * DAY;
    case 'today':
      return t >= sod;
    case 'week':
      return t >= sow;
    case 'lastWeek':
      return t >= sow - 7 * DAY && t < sow;
    case 'month':
      return t >= som;
    case 'lastMonth':
      return t >= solm && t < som;
    default:
      return true;
  }
}

export const INTERVALS: Array<[string, string]> = [
  ['1m', 'Every minute'],
  ['5m', 'Every 5 minutes'],
  ['15m', 'Every 15 minutes'],
  ['manual', 'Manual only'],
];
