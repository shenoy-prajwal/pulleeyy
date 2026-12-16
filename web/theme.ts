// The design's app themes and globe backgrounds, plus states the live data needs
// (draft pull requests, commits with no CI checks).

export interface Theme {
  name: string;
  ground: string; card: string; bd: string; bd2: string; text: string; muted: string; body: string; thead: string; link: string;
  accent: string; onAccent: string; chipOn: string; onChipOn: string; selBg: string; hunkBg: string; addBg: string; addFg: string;
  delBg: string; delFg: string; metaBg: string; ctxBg: string; plus: string; minus: string; ring: string; dot: string; line: string;
  reachBg: string; reachFg: string; linkBg: string; linkFg: string;
  status: Record<'needs' | 'changes' | 'approved' | 'draft', [string, string]>;
  ci: Record<'pass' | 'fail' | 'pending' | 'none', [string, string]>;
}

export interface Background {
  name: string;
  panel: string; bd: string; s1: string; s2: string; s3: string; sbd: string; ring: string; btn: string; btnBd: string; text: string;
  body: string; muted: string; legend: string; segOn: string; segOnText: string; segOff: string; labelHi: string; labelLo: string;
  edge: string; grey: string; nodeBd: string; removedBd: string; impactBd: string; line: string; downBg: string; downFg: string; upBg: string; upFg: string;
  linkBg: string; linkFg: string; fnBd: string;
}

export const THEMES: Record<string, Theme> = {
  light: { name: 'Light', ground: '#F4F5F7', card: '#FFFFFF', bd: '#E3E6EB', bd2: '#D5D9E0', text: '#12161C', muted: '#4B5563', body: '#374151', thead: '#F9FAFB', link: '#1E2A8A', accent: '#3B4BDB', onAccent: '#FFFFFF', chipOn: '#12161C', onChipOn: '#FFFFFF', selBg: '#EEF0FF', hunkBg: '#F9FAFB', addBg: '#DCFCE7', addFg: '#14532D', delBg: '#FEE2E2', delFg: '#7F1D1D', metaBg: '#F3F4F6', ctxBg: '#FFFFFF', plus: '#166534', minus: '#991B1B', ring: '#1E293B', dot: '#B45309', line: '#C5CAD3', reachBg: '#FFEDD5', reachFg: '#7C2D12', linkBg: '#EDE9FE', linkFg: '#4C1D95',
    status: { needs: ['#DBEAFE', '#1E3A8A'], changes: ['#FEF3C7', '#78350F'], approved: ['#D1FAE5', '#064E3B'], draft: ['#E5E7EB', '#374151'] },
    ci: { pass: ['#15803D', '#166534'], fail: ['#B91C1C', '#991B1B'], pending: ['#B45309', '#78350F'], none: ['#9CA3AF', '#4B5563'] } },
  dark: { name: 'Dark', ground: '#0F1419', card: '#161B22', bd: '#2A313B', bd2: '#3A424D', text: '#E6EDF3', muted: '#9AA4B2', body: '#C9D1D9', thead: '#1C222B', link: '#9DB4FF', accent: '#5B6CF5', onAccent: '#FFFFFF', chipOn: '#E6EDF3', onChipOn: '#0F1419', selBg: '#1E2540', hunkBg: '#1C222B', addBg: '#113A22', addFg: '#A7F3C4', delBg: '#4C1D1D', delFg: '#FECACA', metaBg: '#1C222B', ctxBg: '#161B22', plus: '#4ADE80', minus: '#F87171', ring: '#E6EDF3', dot: '#F59E0B', line: '#3A424D', reachBg: '#4A2511', reachFg: '#FED7AA', linkBg: '#3B2A6B', linkFg: '#DDD6FE',
    status: { needs: ['#1E3A8A', '#DBEAFE'], changes: ['#78350F', '#FEF3C7'], approved: ['#064E3B', '#D1FAE5'], draft: ['#2A313B', '#C9D1D9'] },
    ci: { pass: ['#4ADE80', '#86EFAC'], fail: ['#F87171', '#FCA5A5'], pending: ['#FBBF24', '#FDE68A'], none: ['#6B7280', '#9AA4B2'] } },
  warm: { name: 'Warm', ground: '#F3EEE4', card: '#FBF8F2', bd: '#E4DCCD', bd2: '#CFC3AD', text: '#1F1B16', muted: '#5F5649', body: '#3F3830', thead: '#F4EFE6', link: '#7A3E1D', accent: '#B4532E', onAccent: '#FFFFFF', chipOn: '#1F1B16', onChipOn: '#FBF8F2', selBg: '#F6E7D8', hunkBg: '#F4EFE6', addBg: '#DCFCE7', addFg: '#14532D', delBg: '#FEE2E2', delFg: '#7F1D1D', metaBg: '#EEE7DA', ctxBg: '#FBF8F2', plus: '#166534', minus: '#991B1B', ring: '#1F1B16', dot: '#B4532E', line: '#CFC3AD', reachBg: '#FBE3CF', reachFg: '#7C2D12', linkBg: '#EADFF5', linkFg: '#4C1D95',
    status: { needs: ['#DBEAFE', '#1E3A8A'], changes: ['#FEF3C7', '#78350F'], approved: ['#D1FAE5', '#064E3B'], draft: ['#EEE7DA', '#3F3830'] },
    ci: { pass: ['#15803D', '#166534'], fail: ['#B91C1C', '#991B1B'], pending: ['#B45309', '#78350F'], none: ['#A8A29E', '#5F5649'] } },
};

export const BACKGROUNDS: Record<string, Background> = {
  space: { name: 'Space', panel: '#0B1220', bd: '#1E293B', s1: '#1F2D4A', s2: '#111B30', s3: '#0B1220', sbd: '#2A3857', ring: 'rgba(148, 163, 184, 0.16)', btn: '#162033', btnBd: '#334155', text: '#F8FAFC', body: '#E2E8F0', muted: '#94A3B8', legend: '#CBD5E1', segOn: '#E2E8F0', segOnText: '#0B1220', segOff: '#CBD5E1', labelHi: '#F8FAFC', labelLo: '#94A3B8', edge: '#64748B', grey: '#64748B', nodeBd: 'rgba(255,255,255,0.25)', removedBd: '#EDE9FE', impactBd: '#7DD3FC', fnBd: '#C7D2FE', line: '#2A3857', downBg: '#7C2D12', downFg: '#FED7AA', upBg: '#1E3A8A', upFg: '#DBEAFE', linkBg: '#4C1D95', linkFg: '#EDE9FE' },
  ink: { name: 'Ink', panel: '#060606', bd: '#262626', s1: '#2E2E2E', s2: '#161616', s3: '#060606', sbd: '#3A3A3A', ring: 'rgba(200, 200, 200, 0.14)', btn: '#171717', btnBd: '#3F3F3F', text: '#FAFAFA', body: '#E5E5E5', muted: '#A3A3A3', legend: '#D4D4D4', segOn: '#E5E5E5', segOnText: '#060606', segOff: '#D4D4D4', labelHi: '#FAFAFA', labelLo: '#A3A3A3', edge: '#737373', grey: '#737373', nodeBd: 'rgba(255,255,255,0.25)', removedBd: '#EDE9FE', impactBd: '#7DD3FC', fnBd: '#C7D2FE', line: '#3A3A3A', downBg: '#7C2D12', downFg: '#FED7AA', upBg: '#1E3A8A', upFg: '#DBEAFE', linkBg: '#4C1D95', linkFg: '#EDE9FE' },
  slate: { name: 'Slate', panel: '#1E293B', bd: '#334155', s1: '#4B5D78', s2: '#334155', s3: '#1E293B', sbd: '#64748B', ring: 'rgba(203, 213, 225, 0.16)', btn: '#2B3A4F', btnBd: '#475569', text: '#F8FAFC', body: '#E2E8F0', muted: '#A8B4C4', legend: '#D1D9E4', segOn: '#E2E8F0', segOnText: '#1E293B', segOff: '#D1D9E4', labelHi: '#F8FAFC', labelLo: '#B6C0CF', edge: '#8A98AB', grey: '#8A98AB', nodeBd: 'rgba(255,255,255,0.3)', removedBd: '#EDE9FE', impactBd: '#7DD3FC', fnBd: '#C7D2FE', line: '#64748B', downBg: '#7C2D12', downFg: '#FED7AA', upBg: '#1E3A8A', upFg: '#DBEAFE', linkBg: '#4C1D95', linkFg: '#EDE9FE' },
  paper: { name: 'Paper', panel: '#FFFFFF', bd: '#E3E6EB', s1: '#EEF2F8', s2: '#DCE3EE', s3: '#C8D2E1', sbd: '#AEBBCF', ring: 'rgba(30, 41, 59, 0.14)', btn: '#F3F4F6', btnBd: '#D5D9E0', text: '#12161C', body: '#374151', muted: '#4B5563', legend: '#374151', segOn: '#12161C', segOnText: '#FFFFFF', segOff: '#374151', labelHi: '#12161C', labelLo: '#4B5563', edge: '#94A3B8', grey: '#94A3B8', nodeBd: 'rgba(0,0,0,0.3)', removedBd: '#6D28D9', impactBd: '#0369A1', fnBd: '#4338CA', line: '#AEBBCF', downBg: '#FFEDD5', downFg: '#7C2D12', upBg: '#DBEAFE', upFg: '#1E3A8A', linkBg: '#EDE9FE', linkFg: '#4C1D95' },
};

export const RAMP = ['#FDE68A', '#FBBF24', '#F97316', '#EF4444', '#BE185D'];
export const ADDED = '#38BDF8';
export const REMOVED = '#A78BFA';
export const CROSS = '#FB923C';
export const UPSTREAM = '#60A5FA';
export const LINKED = '#A78BFA';

export const bucket = (churn: number, scale: number) => {
  const c = churn * scale;
  return c < 20 ? 0 : c < 60 ? 1 : c < 150 ? 2 : c < 300 ? 3 : 4;
};

/** CSS custom properties for the active theme (--x) and globe background (--g-x). */
export function cssVars(t: Theme, g: Background): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(t)) if (typeof v === 'string') out[`--${k}`] = v;
  for (const [k, v] of Object.entries(g)) out[`--g-${k}`] = v;
  return out;
}

const KEY = 'pulleeyy-appearance';
export function loadAppearance(): { theme: string; bg: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || localStorage.getItem('pulley-appearance') || '{}');
    return { theme: THEMES[raw.theme] ? raw.theme : 'light', bg: BACKGROUNDS[raw.bg] ? raw.bg : 'space' };
  } catch {
    return { theme: 'light', bg: 'space' };
  }
}
export function saveAppearance(theme: string, bg: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ theme, bg }));
  } catch {
    /* storage unavailable */
  }
}

import type { Severity } from '../shared/types';

export const SEV: Record<Severity, [string, string]> = { high: ['#DC2626', 'High'], medium: ['#C2410C', 'Medium'], low: ['#A16207', 'Low'], info: ['#2563EB', 'Note'] };
export const SEV_RANK: Record<Severity, number> = { high: 3, medium: 2, low: 1, info: 0 };

/** Open-risk count and the colour of the highest severity among them, or null when none are open. */
export function riskBadge(items: Array<{ sev: Severity; done: boolean }> | null | undefined): { n: number; color: string; top: Severity } | null {
  const open = (items || []).filter((r) => !r.done);
  if (!open.length) return null;
  let top: Severity = 'info';
  for (const r of open) if (SEV_RANK[r.sev] > SEV_RANK[top]) top = r.sev;
  return { n: open.length, color: SEV[top][0], top };
}
