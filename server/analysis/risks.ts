// Turns a review comment into one severity-rated line. Heuristic: explicit markers that review
// bots and people use ("Critical", "[P1]", "nit:", "Severity: high"), then keywords.

import type { Severity } from '../../shared/types.js';

const AGENTS = /(\[bot\]$|^copilot|coderabbit|sourcery|deepsource|sonar|codacy|claude|greptile|ellipsis|qodo|codium|korbit|bito|reviewdog|github-actions|dependabot|renovate)/i;

export function isAgent(login: string, typename?: string): boolean {
  return typename === 'Bot' || AGENTS.test(login);
}

function plain(md: string): string {
  return md
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<details>[\s\S]*?<\/details>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^>.*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~#]+/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

const EXPLICIT: Array<[RegExp, Severity]> = [
  [/\b(non[- ]blocking|not (a )?blocker|not blocking|optional)\b/i, 'low'],
  [/\b(severity|priority|impact)\s*[:=]\s*(critical|high|blocker|p0|p1)\b/i, 'high'],
  [/\b(severity|priority|impact)\s*[:=]\s*(medium|major|p2)\b/i, 'medium'],
  [/\b(severity|priority|impact)\s*[:=]\s*(low|minor|p3)\b/i, 'low'],
  [/\b(severity|priority|impact)\s*[:=]\s*(info|trivial|nit|p4)\b/i, 'info'],
  [/(🔴|🚨|\[(p0|p1|critical|high|blocker)\]|\b(critical|blocker|blocking)\b)/i, 'high'],
  [/^\W*(warning|issue|bug|problem)\b/i, 'medium'],
  [/^\W*(suggestion|consider|refactor)\b/i, 'low'],
  [/(🟠|\[(p2|medium|major)\]|\bpotential (bug|issue)\b)/i, 'medium'],
  [/(🟡|\[(p3|low|minor)\])/i, 'low'],
  [/(🔵|💡|ℹ️|\[(nit|nitpick|info|p4)\]|^\s*(nit|nitpick|typo|style|question|q|fyi|optional)\s*[:-])/i, 'info'],
];

const KEYWORDS: Array<[RegExp, Severity]> = [
  [/\b(security|vulnerab|injection|xss|csrf|leaks? (secrets?|credentials?|tokens?|pii)|race condition|deadlock|data loss|corrupt|double[- ]charge)\b/i, 'high'],
  [/\b(bug|incorrect|wrong|broken|fails?|failure|exception|null pointer|npe|leak|regression|not thread[- ]safe|missing (check|validation|error handling)|should not|must not|swallow(ed|s)?|lost|loses?|crash(es)?|panic|exceed|unbounded|infinite loop|n\+1)\b/i, 'medium'],
  [/\b(performance|slow|inefficient|consider|could|might|maybe|suggest|prefer|cache|index|timeout|retry|stale)\b/i, 'low'],
  [/\b(nit|style|typo|naming|rename|format(ting)?|whitespace|lgtm|nice|thanks|question|why)\b|\?\s*$/i, 'info'],
];

const CATEGORIES: Array<[RegExp, string]> = [
  [/\b(security|vulnerab|injection|xss|csrf|auth(z|n|entication|orization)?|secret|token|password|pii|redact|encrypt|cookie|consent)\b/i, 'Security'],
  [/\b(race|concurren|thread|lock|deadlock|atomic|parallel|interleav|synchroni)/i, 'Concurrency'],
  [/\b(perf|performance|slow|latency|n\+1|index|cache|memory|cpu|allocation|scan)\b/i, 'Performance'],
  [/\b(tests?|coverage|assert|mock|spec|case)\b/i, 'Tests'],
  [/\b(error|exception|catch|throw|retry|fallback|fail(ure|s)?|swallow|timeout)\b/i, 'Error handling'],
  [/\b(api|contract|schema|breaking|backward|compat|client|endpoint|version|payload|field)\b/i, 'Contract'],
  [/\b(data|transaction|migration|ledger|consisten|rounding|precision|null|duplicate)\b/i, 'Data'],
  [/\b(doc|comment|readme|javadoc|typo)\b/i, 'Docs'],
  [/\b(style|naming|format|lint|nit|readab)\b/i, 'Style'],
];

export function summarizeComment(body: string): { sev: Severity; cat: string; summary: string } {
  const text = plain(body);
  let sev: Severity | null = null;
  for (const [re, s] of EXPLICIT) if (re.test(body)) { sev = s; break; }
  if (!sev) for (const [re, s] of KEYWORDS) if (re.test(text)) { sev = s; break; }
  const cat = CATEGORIES.find(([re]) => re.test(text))?.[1] || 'Review';
  // First sentence, without a leading label ("Nit:", "**Issue**:", "Warning · tests").
  const cleaned = text
    .replace(/^(\W*\s*)?(nit(pick)?|issue|suggestion|question|praise|note|fyi|thought|bug|warning|critical|high|medium|low|p[0-4])\s*([:·|–—-])\s*/i, (_m, _a, _b, _c, sep: string) => (sep === '·' || sep === '|' ? '\u0000' : ''))
    // "Label · category Text": also drop the category word.
    .replace(/^\u0000[a-z][\w-]*\s+/, '')
    .replace(/^\u0000/, '');
  const first = (/^(.{20,}?[.!?])(\s|$)/.exec(cleaned)?.[1] || cleaned).trim();
  let summary = first.length > 120 ? `${first.slice(0, 117).replace(/\s+\S*$/, '')}…` : first;
  if (!summary) {
    // A comment that is only a suggested change.
    const suggestion = /```suggestion[^\n]*\n([\s\S]*?)```/.exec(body)?.[1]?.trim().split('\n')[0]?.trim();
    summary = suggestion ? `Suggests a change: ${suggestion.length > 90 ? `${suggestion.slice(0, 87)}…` : suggestion}` : 'Review comment';
  }
  return { sev: sev || 'low', cat, summary };
}
