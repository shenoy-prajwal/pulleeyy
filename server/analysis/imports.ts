// Import extraction per language, and resolution of import specifiers to repository files.

import { baseName, langOf } from './files.js';
import { maskCode } from './mask.js';

export interface RawImports {
  specs: string[];
  /** JVM package declared by the file. */
  pkg?: string;
  /** Capitalised identifiers used in a JVM file, for same-package and wildcard references. */
  idents?: string[];
  /** Module path declared by a go.mod file. */
  goModule?: string;
}

const JVM = new Set(['java', 'kotlin', 'scala', 'groovy']);
const JS = new Set(['ts', 'js']);

function allMatches(re: RegExp, s: string, group = 1): string[] {
  const out: string[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[group]) out.push(m[group]);
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  return out;
}

export function extractImports(path: string, content: string, lang = langOf(path)): RawImports | null {
  if (lang === 'gomod') {
    const m = /^module\s+(\S+)/m.exec(content);
    return m ? { specs: [], goModule: m[1] } : null;
  }
  if (JS.has(lang)) {
    const src = maskCode(content, lang, true);
    const specs = [
      ...allMatches(/\bimport\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"\n]+)['"]/g, src),
      ...allMatches(/\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s*(?:as\s+[\w$]+\s+)?from\s+['"]([^'"\n]+)['"]/g, src),
      ...allMatches(/\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g, src),
      ...allMatches(/\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g, src),
    ];
    return { specs: Array.from(new Set(specs)) };
  }
  if (JVM.has(lang)) {
    const code = maskCode(content, lang, false);
    const pkg = /^\s*package\s+([\w.]+)/m.exec(code)?.[1];
    const specs: string[] = [];
    const re = /^\s*import\s+(static\s+)?([\w.]+?)(\.\*|\._|\.\{([^}]*)\})?\s*(?:as\s+\w+)?\s*;?\s*$/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(code))) {
      if (m[4]) {
        for (const part of m[4].split(',')) {
          const name = part.trim().split(/\s/)[0];
          if (name) specs.push(`${m[2]}.${name}`);
        }
      } else if (m[3]) specs.push(`${m[2]}.*`);
      else specs.push((m[1] ? 'static:' : '') + m[2]);
    }
    const idents = Array.from(new Set(code.match(/\b[A-Z][A-Za-z0-9_]*\b/g) || [])).slice(0, 600);
    return { specs, pkg, idents };
  }
  if (lang === 'python') {
    const code = maskCode(content, lang, false);
    const specs: string[] = [];
    for (const list of allMatches(/^\s*import\s+([\w.]+(?:\s*,\s*[\w.]+)*)/gm, code)) {
      for (const p of list.split(',')) specs.push(p.trim());
    }
    const re = /^\s*from\s+(\.+[\w.]*|[\w.]+)\s+import\s+\(?([^)\n]*)/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(code))) {
      const names = m[2].split(',').map((s) => s.trim().split(/\s+/)[0]).filter((s) => s && s !== '*' && s !== '(');
      specs.push(`from:${m[1]}:${names.join(',')}`);
    }
    return { specs };
  }
  if (lang === 'go') {
    const code = maskCode(content, lang, true);
    const specs = allMatches(/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm, code);
    for (const block of allMatches(/^\s*import\s*\(([\s\S]*?)\)/gm, code)) {
      specs.push(...allMatches(/(?:^|\n)\s*(?:[\w.]+\s+)?"([^"]+)"/g, block));
    }
    return { specs: Array.from(new Set(specs)) };
  }
  if (lang === 'ruby') {
    const code = maskCode(content, lang, true);
    return { specs: allMatches(/\brequire_relative\s*\(?\s*['"]([^'"]+)['"]/g, code).map((s) => `rel:${s}`) };
  }
  if (lang === 'rust') {
    const code = maskCode(content, lang, false);
    return {
      specs: [
        ...allMatches(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm, code).map((s) => `mod:${s}`),
        ...allMatches(/\buse\s+crate::([\w:]+)/g, code).map((s) => `crate:${s}`),
      ],
    };
  }
  return null;
}

// ---------------- resolution ----------------

function dirOf(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

function joinPath(dir: string, rel: string): string | null {
  const parts = dir ? dir.split('/') : [];
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join('/');
}

const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte'];

export function resolveImports(infos: Map<string, RawImports>, paths: Set<string>): Map<string, string[]> {
  // JVM: fully-qualified class name -> path, package -> classes
  const fqn = new Map<string, string>();
  const pkgClasses = new Map<string, Array<{ simple: string; path: string }>>();
  // Python: dotted module suffix -> paths
  const pyIndex = new Map<string, string[]>();
  // Go: module path -> root dir; dir -> files
  const goModules: Array<{ mod: string; root: string }> = [];
  const goDirs = new Map<string, string[]>();

  for (const p of paths) {
    const lang = langOf(p);
    const info = infos.get(p);
    if (JVM.has(lang) && info?.pkg) {
      const simple = baseName(p).replace(/\.[^.]+$/, '');
      fqn.set(`${info.pkg}.${simple}`, p);
      const list = pkgClasses.get(info.pkg) || [];
      list.push({ simple, path: p });
      pkgClasses.set(info.pkg, list);
    } else if (lang === 'python') {
      const segs = p.replace(/\.py$/, '').split('/');
      if (segs[segs.length - 1] === '__init__') segs.pop();
      for (let k = 1; k <= segs.length; k++) {
        const key = segs.slice(segs.length - k).join('.');
        const list = pyIndex.get(key) || [];
        list.push(p);
        pyIndex.set(key, list);
      }
    } else if (lang === 'go' && !p.endsWith('_test.go')) {
      const d = dirOf(p);
      const list = goDirs.get(d) || [];
      list.push(p);
      goDirs.set(d, list);
    }
    if (info?.goModule) goModules.push({ mod: info.goModule, root: dirOf(p) });
  }
  goModules.sort((a, b) => b.mod.length - a.mod.length);

  const pyLookup = (mod: string): string | null => {
    const list = pyIndex.get(mod);
    if (!list || !list.length) return null;
    if (list.length === 1) return list[0];
    if (!mod.includes('.')) {
      // A bare module name: only trust a top-level file.
      const top = list.find((p) => !p.replace(/\/__init__\.py$/, '.py').includes('/'));
      return top || null;
    }
    return [...list].sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  };

  const tryJs = (base: string): string | null => {
    if (paths.has(base)) return base;
    const noJs = base.replace(/\.(m|c)?js$/, '');
    for (const e of JS_EXTS) if (paths.has(noJs + e)) return noJs + e;
    for (const e of JS_EXTS) if (paths.has(`${base}/index${e}`)) return `${base}/index${e}`;
    return null;
  };

  const out = new Map<string, string[]>();
  for (const [p, info] of infos) {
    if (!paths.has(p) || !info.specs) continue;
    const lang = langOf(p);
    const dir = dirOf(p);
    const deps = new Set<string>();
    const add = (t: string | null | undefined) => {
      if (t && t !== p && paths.has(t)) deps.add(t);
    };

    if (JS.has(lang)) {
      for (const spec of info.specs) {
        if (spec.startsWith('.')) {
          const j = joinPath(dir, spec);
          if (j !== null) add(tryJs(j));
        } else if (spec.startsWith('@/') || spec.startsWith('~/')) {
          add(tryJs('src/' + spec.slice(2)));
        } else if (spec.startsWith('/')) {
          add(tryJs(spec.slice(1)));
        } else if (spec.includes('/') && !spec.startsWith('@')) {
          add(tryJs(spec) || tryJs('src/' + spec));
        }
      }
    } else if (JVM.has(lang)) {
      const idents = new Set(info.idents || []);
      for (const spec of info.specs) {
        if (spec.endsWith('.*')) {
          const pkg = spec.slice(0, -2);
          for (const c of pkgClasses.get(pkg) || []) if (idents.has(c.simple)) add(c.path);
          // a wildcard on a class imports its nested members
          add(fqn.get(pkg));
          continue;
        }
        let name = spec.replace(/^static:/, '');
        for (let k = 0; k < 3 && name; k++) {
          const hit = fqn.get(name);
          if (hit) {
            add(hit);
            break;
          }
          name = name.slice(0, Math.max(0, name.lastIndexOf('.')));
        }
      }
      if (info.pkg) for (const c of pkgClasses.get(info.pkg) || []) if (idents.has(c.simple)) add(c.path);
    } else if (lang === 'python') {
      for (const spec of info.specs) {
        if (spec.startsWith('from:')) {
          const [, mod, namesRaw] = spec.split(':');
          const names = namesRaw ? namesRaw.split(',').filter(Boolean) : [];
          if (mod.startsWith('.')) {
            const dots = /^\.+/.exec(mod)![0].length;
            let base: string | null = dir;
            for (let k = 1; k < dots && base !== null; k++) base = base ? dirOf(base) : null;
            if (base === null) continue;
            const rest = mod.slice(dots).replace(/\./g, '/');
            const modBase = rest ? (base ? `${base}/${rest}` : rest) : base;
            let hitAny = false;
            for (const n of names) {
              const sub = modBase ? `${modBase}/${n}` : n;
              const t = paths.has(`${sub}.py`) ? `${sub}.py` : paths.has(`${sub}/__init__.py`) ? `${sub}/__init__.py` : null;
              if (t) {
                add(t);
                hitAny = true;
              }
            }
            if (!hitAny && modBase) add(paths.has(`${modBase}.py`) ? `${modBase}.py` : `${modBase}/__init__.py`);
          } else {
            let hitAny = false;
            for (const n of names) {
              const t = pyLookup(`${mod}.${n}`);
              if (t) {
                add(t);
                hitAny = true;
              }
            }
            if (!hitAny) add(pyLookup(mod));
          }
        } else {
          let mod = spec;
          while (mod) {
            const t = pyLookup(mod);
            if (t) {
              add(t);
              break;
            }
            mod = mod.slice(0, Math.max(0, mod.lastIndexOf('.')));
          }
        }
      }
    } else if (lang === 'go') {
      for (const spec of info.specs) {
        const m = goModules.find((g) => spec === g.mod || spec.startsWith(g.mod + '/'));
        if (!m) continue;
        const sub = spec.slice(m.mod.length).replace(/^\//, '');
        const target = [m.root, sub].filter(Boolean).join('/');
        for (const f of (goDirs.get(target) || []).slice(0, 12)) add(f);
      }
    } else if (lang === 'ruby') {
      for (const spec of info.specs) {
        const j = joinPath(dir, spec.slice(4));
        if (j) add(paths.has(j) ? j : `${j}.rb`);
      }
    } else if (lang === 'rust') {
      const own = baseName(p);
      const modDir = own === 'mod.rs' || own === 'lib.rs' || own === 'main.rs' ? dir : p.replace(/\.rs$/, '');
      const srcIdx = p.lastIndexOf('/src/');
      const crateSrc = p.startsWith('src/') ? 'src' : srcIdx >= 0 ? p.slice(0, srcIdx + 4) : null;
      for (const spec of info.specs) {
        if (spec.startsWith('mod:')) {
          const name = spec.slice(4);
          const a = modDir ? `${modDir}/${name}.rs` : `${name}.rs`;
          const b = modDir ? `${modDir}/${name}/mod.rs` : `${name}/mod.rs`;
          add(paths.has(a) ? a : b);
        } else if (crateSrc) {
          const segs = spec.slice(6).split('::');
          for (let k = segs.length; k > 0; k--) {
            const base = `${crateSrc}/${segs.slice(0, k).join('/')}`;
            if (paths.has(`${base}.rs`)) { add(`${base}.rs`); break; }
            if (paths.has(`${base}/mod.rs`)) { add(`${base}/mod.rs`); break; }
          }
        }
      }
    }
    if (deps.size) out.set(p, Array.from(deps).sort());
  }
  return out;
}
