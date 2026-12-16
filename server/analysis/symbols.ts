// Heuristic declaration finder: classes, methods, functions, config keys and headings,
// each with the 1-based line range it spans. Good enough to bucket diff lines by symbol.

import { maskCode } from './mask.js';

export interface Decl {
  name: string;
  qname: string;
  type: string;
  start: number;
  end: number;
}

type Detector = (line: string, ctx: { depth: number; inClass: Decl | null; indent: number; inClassDepth: number; raw: string }) => { name: string; type: string; qual?: string } | null;

const CONTROL = /^(if|for|foreach|while|switch|catch|return|new|else|throw|do|try|synchronized|case|assert|super|this|await|yield|typeof|delete|using|lock|when|match|loop|unsafe|defer|go|select)\b/;

const JAVA_METHOD = /^(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:(?:public|protected|private|static|final|abstract|synchronized|native|default|strictfp|override|virtual|async|sealed|internal|extern|unsafe|partial|new|open|suspend|inline|operator|infix|tailrec|external|actual|expect)\s+)*(?:<[^>]+>\s+)?([\w.$]+(?:<[^()]*>)?(?:\[\])*\??)\s+([A-Za-z_$][\w$]*)\s*\(/;
const JAVA_CTOR = /^(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:public|protected|private|internal)\s+([A-Z][\w$]*)\s*\(/;
const CLASS_LIKE = /\b(class|interface|enum|record|@interface|object|trait|struct|protocol|extension)\s+([A-Za-z_$][\w$]*)/;
const KOTLIN_FUN = /\bfun\s+(?:<[^>]+>\s*)?(?:[\w.<>?]+\.)?([A-Za-z_][\w]*)\s*\(/;
const SCALA_DEF = /\bdef\s+([A-Za-z_][\w]*)/;
const SWIFT_FUNC = /\bfunc\s+([A-Za-z_][\w]*)/;

const jvmDetector: Detector = (raw, ctx) => {
  // Drop leading annotations; an annotation-only line declares nothing.
  const line = raw.trim().replace(/^(?:@(?!interface\b)[\w.]+(?:\([^)]*\))?\s*)+/, '');
  if (!line) return null;
  if (/^companion\s+object\b/.test(line)) return { name: 'Companion', type: 'class' };
  const cls = CLASS_LIKE.exec(line);
  if (cls && !CONTROL.test(line) && !/[=(]\s*(new\s+)?\w*\s*(class|object)\b/.test(line) && !/\.class\b/.test(line)) {
    const k = cls[1];
    const type = k === 'interface' || k === 'protocol' || k === 'trait' ? 'interface' : k === 'enum' ? 'enum' : 'class';
    return { name: cls[2], type };
  }
  if (CONTROL.test(line)) return null;
  let m = KOTLIN_FUN.exec(line) || SCALA_DEF.exec(line) || SWIFT_FUNC.exec(line);
  if (m) return { name: m[1], type: 'method' };
  m = JAVA_CTOR.exec(line);
  if (m && (!ctx.inClass || ctx.inClass.name === m[1])) return { name: m[1], type: 'constructor' };
  m = JAVA_METHOD.exec(line);
  if (m && ctx.inClass && !/^(return|throw|else|new|case|package|import)$/.test(m[1])) return { name: m[2], type: 'method' };
  return null;
};

const JS_FUNC = /\b(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[<(]/;
const JS_CLASS = /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/;
const TS_TYPE = /^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?(interface|enum|namespace|module)\s+([A-Za-z_$][\w$.]*)/;
const TS_ALIAS = /^\s*(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*=/;
const JS_ARROW = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::\s*[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>|\(\s*$)/;
const JS_TOP_CONST = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/;
const JS_METHOD = /^\s*(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set|declare)\s+)*\*?\s*(#?[A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/;

const JS_TEST = /^\s*(describe|context|suite|it|test)(?:\.(?:only|skip|each\([^)]*\)))?\(\s*(['"`])(.+?)\2/;

const jsDetector: Detector = (line, ctx) => {
  // Test blocks: describe('...') / it('...'), named by their string (read from the raw line).
  const t = JS_TEST.exec(ctx.raw);
  if (t && /^\s*(describe|context|suite|it|test)\b/.test(line)) return { name: t[3].slice(0, 70), type: t[1] === 'it' || t[1] === 'test' ? 'test' : 'suite' };
  let m = JS_CLASS.exec(line);
  if (m) return { name: m[1], type: 'class' };
  m = TS_TYPE.exec(line);
  if (m) return { name: m[2], type: m[1] === 'enum' ? 'enum' : m[1] === 'interface' ? 'interface' : 'namespace' };
  m = TS_ALIAS.exec(line);
  if (m) return { name: m[1], type: 'type' };
  m = JS_FUNC.exec(line);
  if (m && !/^\s*(return|await)\b/.test(line)) return { name: m[1], type: 'function' };
  m = JS_ARROW.exec(line);
  if (m) return { name: m[1], type: 'function' };
  if (ctx.depth === 0 && ctx.indent === 0) {
    m = JS_TOP_CONST.exec(line);
    if (m) return { name: m[1], type: 'const' };
  }
  if (ctx.inClass && ctx.depth === ctx.inClassDepth) {
    m = JS_METHOD.exec(line);
    if (m && !CONTROL.test(line.trim()) && m[1] !== 'function') return { name: m[1], type: 'method' };
  }
  return null;
};

const GO_FUNC = /^func\s+(?:\(\s*\w*\s*\*?\s*([\w.]+)(?:\[[^\]]*\])?\s*\)\s*)?([A-Za-z_]\w*)/;
const GO_TYPE = /^type\s+([A-Za-z_]\w*)(?:\[[^\]]*\])?\s+(struct|interface)\b/;
const goDetector: Detector = (line) => {
  let m = GO_FUNC.exec(line);
  if (m) return { name: m[2], type: m[1] ? 'method' : 'function', qual: m[1] };
  m = GO_TYPE.exec(line);
  if (m) return { name: m[1], type: m[2] === 'interface' ? 'interface' : 'class' };
  return null;
};

const RUST_FN = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:default\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)/;
const RUST_TYPE = /^\s*(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait|union|mod)\s+([A-Za-z_]\w*)/;
const RUST_IMPL = /^\s*impl(?:<[^>]*>)?\s+(?:[\w:<>, &']+\s+for\s+)?([\w:]+)/;
const rustDetector: Detector = (line, ctx) => {
  let m = RUST_FN.exec(line);
  if (m) return { name: m[1], type: ctx.inClass ? 'method' : 'function' };
  m = RUST_TYPE.exec(line);
  if (m) return { name: m[2], type: m[1] === 'trait' ? 'interface' : m[1] === 'mod' ? 'namespace' : 'class' };
  m = RUST_IMPL.exec(line);
  if (m) return { name: m[1].split('::').pop()!, type: 'class' };
  return null;
};

const HCL_BLOCK = /^(resource|module|data|variable|output|provider|locals|terraform)\b\s*(?:"([^"]+)")?\s*(?:"([^"]+)")?\s*\{/;
const hclDetector: Detector = (line) => {
  const m = HCL_BLOCK.exec(line);
  if (!m) return null;
  const name = m[3] ? `${m[2]}.${m[3]}` : m[2] || m[1];
  return { name, type: m[1] };
};

const SHELL_FN = /^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{?/;
const shellDetector: Detector = (line) => {
  const m = SHELL_FN.exec(line);
  return m ? { name: m[1], type: 'function' } : null;
};

const CSS_RULE = /^([^{}@\s][^{}]*?)\s*\{\s*$/;
const cssDetector: Detector = (line, ctx) => {
  if (ctx.depth !== 0) return null;
  const m = CSS_RULE.exec(line) || /^(@(?:media|keyframes|supports)[^{]*)\{/.exec(line);
  return m ? { name: m[1].trim().slice(0, 60), type: 'rule' } : null;
};

const BRACE_DETECTORS: Record<string, Detector> = {
  java: jvmDetector, kotlin: jvmDetector, scala: jvmDetector, groovy: jvmDetector, csharp: jvmDetector, swift: jvmDetector, dart: jvmDetector, php: jvmDetector,
  ts: jsDetector, js: jsDetector, go: goDetector, rust: rustDetector, hcl: hclDetector, shell: shellDetector, css: cssDetector,
  c: goDetector, cpp: jvmDetector,
};

/** Brace-delimited languages: detect a declaration per line, then extend it to its matching close brace. */
function braceDecls(content: string, lang: string): Decl[] {
  const detector = BRACE_DETECTORS[lang];
  const code = maskCode(content, lang, false);
  const lines = code.split('\n');
  const rawLines = content.split('\n');
  // brace depth at the start of each line, and the line where each opening brace closes
  const depthAt = new Int32Array(lines.length + 1);
  const closeOf = new Map<number, number>(); // offset of '{' -> line index of matching '}'
  const stack: number[] = [];
  const lineOfOffset: number[] = [];
  let depth = 0;
  let off = 0;
  for (let li = 0; li < lines.length; li++) {
    depthAt[li] = depth;
    const l = lines[li];
    for (let k = 0; k < l.length; k++) {
      const ch = l[k];
      if (ch === '{') {
        stack.push(off + k);
        depth++;
      } else if (ch === '}') {
        const o = stack.pop();
        if (o !== undefined) closeOf.set(o, li);
        depth = Math.max(0, depth - 1);
      }
    }
    lineOfOffset.push(off);
    off += l.length + 1;
  }

  const decls: Decl[] = [];
  const open: Array<Decl & { bodyDepth: number }> = [];
  const isCont = (s: string) => /[([{,=:|&+\-?.<>]\s*$|=>\s*$/.test(s);

  for (let li = 0; li < lines.length; li++) {
    const l = lines[li];
    if (!l.trim()) continue;
    while (open.length && open[open.length - 1].end < li + 1) open.pop();
    const cls = [...open].reverse().find((d) => d.type === 'class' || d.type === 'interface' || d.type === 'enum' || d.type === 'object') || null;
    const indent = /^\s*/.exec(l)![0].length;
    const hit = detector(l, { depth: depthAt[li], inClass: cls, indent, inClassDepth: cls ? cls.bodyDepth : -1, raw: rawLines[li] || '' });
    if (!hit) continue;
    // Find where the body opens or the statement ends: the first '{' (a body), a ';' outside
    // parentheses, or the end of a line with balanced parentheses that does not continue.
    let end = li;
    let bodyDepth = depthAt[li] + 1;
    let found = false;
    let parens = 0;
    for (let lj = li; lj < Math.min(lines.length, li + 12) && !found; lj++) {
      const s = lines[lj];
      for (let k = 0; k < s.length; k++) {
        const ch = s[k];
        if (ch === '(' || ch === '[') parens++;
        else if (ch === ')' || ch === ']') parens--;
        else if (ch === '{') {
          const close = closeOf.get(lineOfOffset[lj] + k);
          end = close ?? lj;
          bodyDepth = depthAt[lj] + (s.slice(0, k).split('{').length - s.slice(0, k).split('}').length) + 1;
          found = true;
          break;
        } else if (ch === ';' && parens <= 0) {
          end = lj;
          found = true;
          break;
        } else if (ch === '=' && s[k + 1] !== '=' && s[k + 1] !== '>' && s[k - 1] !== '=' && s[k - 1] !== '!' && s[k - 1] !== '<' && s[k - 1] !== '>' && (lang === 'kotlin' || lang === 'scala') && hit.type === 'method' && parens <= 0) {
          end = lj;
          found = true;
          break;
        }
      }
      if (!found && parens <= 0 && !isCont(s) && !(lines[lj + 1] || '').trim().match(/^[.?:{]|^(throws|extends|implements|where)\b/)) {
        end = lj;
        found = true;
      }
    }
    const parent = [...open].reverse().find((d) => d.start - 1 <= li && d.end >= li + 1) || null;
    const qualPrefix = hit.qual || (parent ? parent.qname : '');
    const d = { name: hit.name, qname: qualPrefix ? `${qualPrefix}.${hit.name}` : hit.name, type: hit.type, start: li + 1, end: Math.max(li, end) + 1, bodyDepth };
    decls.push({ name: d.name, qname: d.qname, type: d.type, start: d.start, end: d.end });
    if (d.end > d.start) open.push(d);
  }
  return decls;
}

/** Indentation-delimited: Python and Ruby. */
function indentDecls(content: string, lang: string): Decl[] {
  const code = maskCode(content, lang, false);
  const lines = code.split('\n');
  const re = lang === 'python' ? /^(\s*)(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/ : /^(\s*)(def|class|module)\s+(?:self\.)?([\w:?!=]+)/;
  const decls: Decl[] = [];
  const stack: Array<{ indent: number; qname: string; idx: number }> = [];
  const close = (li: number, indent: number) => {
    while (stack.length && stack[stack.length - 1].indent >= indent) {
      const top = stack.pop()!;
      let end = li;
      while (end > decls[top.idx].start && !lines[end - 1].trim()) end--;
      decls[top.idx].end = end;
    }
  };
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li];
    if (!l.trim()) continue;
    const indent = /^\s*/.exec(l)![0].length;
    if (lang === 'ruby' && /^\s*end\b/.test(l)) {
      const top = stack[stack.length - 1];
      if (top && top.indent === indent) {
        stack.pop();
        decls[top.idx].end = li + 1;
      }
      continue;
    }
    if (lang === 'python' && !/^\s*[@)\]}]/.test(l)) close(li, indent);
    const m = re.exec(l);
    if (!m) continue;
    const parent = stack[stack.length - 1];
    const qname = parent ? `${parent.qname}.${m[3]}` : m[3];
    const type = m[2] === 'def' ? (parent ? 'method' : 'function') : m[2] === 'module' ? 'namespace' : 'class';
    decls.push({ name: m[3], qname, type, start: li + 1, end: lines.length });
    stack.push({ indent, qname, idx: decls.length - 1 });
  }
  if (lang === 'python') close(lines.length, 0);
  return decls;
}

/** YAML / JSON style: the first two levels of keys. */
function keyDecls(content: string, lang: string): Decl[] {
  const lines = content.split('\n');
  const re = lang === 'json' ? /^(\s*)"([^"]+)"\s*:/ : /^(\s*)(-\s+)?(["']?)([^\s#:'"{}[\],&*!|>%@`][^:#]*?)\3\s*:(\s|$)/;
  const keys: Array<{ li: number; indent: number; name: string }> = [];
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li];
    if (lang !== 'json' && /^---/.test(l)) {
      keys.push({ li, indent: -1, name: '' });
      continue;
    }
    const m = re.exec(l);
    if (!m) continue;
    let indent = m[1].length;
    let name = lang === 'json' ? m[2] : m[4];
    if (lang !== 'json' && m[2]) {
      indent += m[2].length;
      const val = /:\s*(.+)$/.exec(l)?.[1]?.trim();
      if (val && /^(name|id|key|kind)$/.test(name)) name = val.replace(/^["']|["']$/g, '');
    }
    keys.push({ li, indent, name: name.trim() });
  }
  const indents = Array.from(new Set(keys.filter((k) => k.indent >= 0).map((k) => k.indent))).sort((a, b) => a - b);
  if (!indents.length) return [];
  const l1 = indents[0];
  const l2 = indents[1];
  const decls: Decl[] = [];
  let parent: Decl | null = null;
  const endAt = (from: number, maxIndent: number) => {
    for (const k of keys) if (k.li > from && k.indent <= maxIndent) return k.li;
    return lines.length;
  };
  for (const k of keys) {
    if (k.indent === l1) {
      parent = { name: k.name, qname: k.name, type: 'key', start: k.li + 1, end: endAt(k.li, l1) };
      decls.push(parent);
    } else if (l2 !== undefined && k.indent === l2 && parent && k.li < parent.end) {
      decls.push({ name: k.name, qname: `${parent.qname}.${k.name}`, type: 'key', start: k.li + 1, end: Math.min(parent.end, endAt(k.li, l2)) });
    }
  }
  return decls;
}

function headingDecls(content: string): Decl[] {
  const lines = content.split('\n');
  const heads: Array<{ li: number; level: number; name: string }> = [];
  let fence = false;
  lines.forEach((l, li) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = !fence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (m) heads.push({ li, level: m[1].length, name: m[2] });
  });
  return heads.map((h, i) => {
    const next = heads.slice(i + 1).find((x) => x.level <= h.level);
    return { name: h.name.slice(0, 60), qname: h.name.slice(0, 60), type: 'section', start: h.li + 1, end: next ? next.li : lines.length };
  });
}

function sectionDecls(content: string, re: RegExp, type: string): Decl[] {
  const lines = content.split('\n');
  const heads: Array<{ li: number; name: string }> = [];
  lines.forEach((l, li) => {
    const m = re.exec(l);
    if (m) heads.push({ li, name: (m[2] || m[1]).trim() });
  });
  return heads.map((h, i) => ({ name: h.name, qname: h.name, type, start: h.li + 1, end: i + 1 < heads.length ? heads[i + 1].li : lines.length }));
}

function propertiesDecls(content: string): Decl[] {
  const out: Decl[] = [];
  content.split('\n').forEach((l, li) => {
    const m = /^\s*([\w.\-[\]]+)\s*[=:]/.exec(l);
    if (!m || l.trim().startsWith('#')) return;
    const group = m[1].split('.').slice(0, 2).join('.');
    out.push({ name: group, qname: group, type: 'key', start: li + 1, end: li + 1 });
  });
  return out;
}

function xmlDecls(content: string): Decl[] {
  const lines = content.split('\n');
  const tags: Array<{ li: number; indent: number; name: string }> = [];
  lines.forEach((l, li) => {
    const m = /^(\s*)<([A-Za-z][\w.:-]*)[\s>/]/.exec(l);
    if (m) tags.push({ li, indent: m[1].length, name: m[2] });
  });
  const indents = Array.from(new Set(tags.map((t) => t.indent))).sort((a, b) => a - b);
  const [, l1, l2] = indents;
  if (l1 === undefined) return [];
  const decls: Decl[] = [];
  const endAt = (from: number, maxIndent: number) => {
    for (const t of tags) if (t.li > from && t.indent <= maxIndent) return t.li;
    return lines.length;
  };
  let parent: Decl | null = null;
  for (const t of tags) {
    if (t.indent === l1) {
      parent = { name: t.name, qname: t.name, type: 'element', start: t.li + 1, end: endAt(t.li, l1) };
      decls.push(parent);
    } else if (l2 !== undefined && t.indent === l2 && parent && t.li < parent.end) {
      const end = Math.min(parent.end, endAt(t.li, l2));
      let name = t.name;
      const body = lines.slice(t.li, end).join('\n');
      const art = /<artifactId>([^<]+)<\/artifactId>/.exec(body);
      if ((t.name === 'dependency' || t.name === 'plugin') && art) name = art[1];
      decls.push({ name, qname: `${parent.qname}.${name}`, type: 'element', start: t.li + 1, end });
    }
  }
  return decls;
}

export function parseDecls(lang: string, content: string): Decl[] {
  try {
    if (BRACE_DETECTORS[lang]) return braceDecls(content, lang);
    if (lang === 'python' || lang === 'ruby') return indentDecls(content, lang);
    if (lang === 'yaml' || lang === 'json') return keyDecls(content, lang);
    if (lang === 'markdown') return headingDecls(content);
    if (lang === 'toml' || lang === 'ini') return sectionDecls(content, /^\s*\[\[?([^\]]+)\]\]?/, 'section');
    if (lang === 'dockerfile') return sectionDecls(content, /^\s*FROM\s+(\S+)(?:\s+AS\s+(\S+))?/i, 'stage');
    if (lang === 'sql') return sectionDecls(content, /^\s*(?:CREATE|ALTER|DROP)\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|INDEX|FUNCTION|PROCEDURE|TRIGGER|SEQUENCE|TYPE|SCHEMA)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?([\w."`[\]]+)/i, 'statement');
    if (lang === 'properties') return propertiesDecls(content);
    if (lang === 'xml') return xmlDecls(content);
  } catch {
    /* a parser failure only costs symbol detail */
  }
  return [];
}

/** For each 1-based line, the index of the innermost declaration covering it (or -1). */
export function ownerMap(decls: Decl[], lineCount: number): Int32Array {
  const owner = new Int32Array(lineCount + 2).fill(-1);
  const order = decls.map((d, i) => i).sort((a, b) => (decls[b].end - decls[b].start) - (decls[a].end - decls[a].start));
  for (const i of order) {
    const d = decls[i];
    for (let l = Math.max(1, d.start); l <= Math.min(lineCount + 1, d.end); l++) owner[l] = i;
  }
  return owner;
}

/** Best-effort name from a single line, used for @@ hunk headings when no file text is available. */
export function nameFromLine(lang: string, line: string): { name: string; type: string } | null {
  const detector = BRACE_DETECTORS[lang];
  if (detector) {
    const hit = detector(line, { depth: 0, inClass: { name: '', qname: '', type: 'class', start: 0, end: 0 }, indent: 0, inClassDepth: 0, raw: line });
    if (hit) return { name: hit.name, type: hit.type };
  }
  const py = /^\s*(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/.exec(line);
  if (py) return { name: py[2], type: py[1] === 'def' ? 'function' : 'class' };
  return null;
}
