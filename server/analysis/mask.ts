// Blanks out comments (and optionally string contents) while keeping every newline and
// column, so regexes and brace matching can run on code without tripping on literals.

const C_FAMILY = new Set(['java', 'kotlin', 'scala', 'groovy', 'ts', 'js', 'go', 'rust', 'csharp', 'php', 'swift', 'c', 'cpp', 'objc', 'dart', 'hcl', 'proto', 'graphql', 'css']);
const HASH_FAMILY = new Set(['python', 'ruby', 'shell', 'elixir', 'r', 'yaml', 'toml', 'dockerfile', 'make', 'properties', 'ini']);
const TRIPLE = new Set(['python', 'kotlin', 'scala', 'groovy', 'java', 'swift', 'dart']);
const BACKTICK = new Set(['ts', 'js', 'go']);

export function maskCode(src: string, lang: string, keepStrings = false): string {
  const cLike = C_FAMILY.has(lang);
  const hash = HASH_FAMILY.has(lang) || lang === 'php';
  if (!cLike && !hash) return src;
  const out = src.split('');
  const n = src.length;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to && k < n; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (cLike && c === '/' && d === '/') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      blank(i, end);
      i = end;
      continue;
    }
    if (cLike && c === '/' && d === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      blank(i, end);
      i = end;
      continue;
    }
    if (hash && c === '#' && !(lang === 'rust')) {
      // In shell, ${#var} and $# are not comments.
      if (lang === 'shell' && i > 0 && (src[i - 1] === '$' || src[i - 1] === '{')) { i++; continue; }
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      blank(i, end);
      i = end;
      continue;
    }
    if ((c === '"' || c === "'") && TRIPLE.has(lang) && src[i + 1] === c && src[i + 2] === c) {
      const e = src.indexOf(c + c + c, i + 3);
      const end = e < 0 ? n : e + 3;
      if (!keepStrings) blank(i + 3, end - 3);
      i = end;
      continue;
    }
    if (c === '`' && BACKTICK.has(lang)) {
      let j = i + 1;
      while (j < n && src[j] !== '`') j += src[j] === '\\' && lang !== 'go' ? 2 : 1;
      if (!keepStrings) blank(i + 1, j);
      i = j + 1;
      continue;
    }
    if (c === '"' || (c === "'" && lang !== 'rust') || (c === "'" && lang === 'rust' && /^'(\\.|[^\\'])'/.test(src.slice(i, i + 4)))) {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      if (!keepStrings) blank(i + 1, j);
      i = j + 1;
      continue;
    }
    i++;
  }
  return out.join('');
}
