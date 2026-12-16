// Cross-service contracts. Per repository we record what it provides (HTTP routes, published
// packages, event schemas, JVM classes) and what it consumes (URL paths, imports it cannot
// resolve itself). Matching them across watched repositories gives consumer -> provider links.

import type { Link, Related, Via } from '../../shared/types.js';
import { baseName, isTestPath, langOf } from './files.js';
import type { RawImports } from './imports.js';
import { maskCode } from './mask.js';

export interface Contracts {
  npm: Array<{ name: string; dir: string; entry: string | null }>;
  routes: Array<{ path: string; file: string }>;
  refs: Record<string, string[]>;
  schemas: Record<string, string>;
}

export const emptyContracts = (): Contracts => ({ npm: [], routes: [], refs: {}, schemas: {} });

/** Files the snapshot must read for contracts even though they are not code. */
export function isContractFile(path: string): boolean {
  const b = baseName(path).toLowerCase();
  return b === 'package.json' || /\.(avsc|proto)$/.test(b) || /^(openapi|swagger|api)[\w.-]*\.(ya?ml|json)$/.test(b);
}

const SPRING_MAP = /@(Get|Post|Put|Delete|Patch|Request)Mapping\s*(?:\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"]*)"[^)]*\)|\(\s*\)|(?=\s))/g;
const EXPRESS_ROUTE = /\b(?:app|router|server|api|route[rs]?)\.(?:get|post|put|delete|patch|all)\(\s*['"`](\/[^'"`]*)['"`]/g;
const NEST_CTRL = /@Controller\(\s*['"`]([^'"`]*)['"`]/;
const NEST_ROUTE = /@(?:Get|Post|Put|Delete|Patch|All)\(\s*['"`]([^'"`]*)['"`]\s*\)/g;
const PY_ROUTE = /@\w+\.(?:get|post|put|delete|patch|route|api_route)\(\s*['"](\/[^'"]*)['"]/g;
const DJANGO_PATH = /\b(?:re_)?path\(\s*r?['"]\^?([^'"$]+)\$?['"]/g;
const GO_ROUTE = /\.(?:HandleFunc|Handle|GET|POST|PUT|DELETE|PATCH|Get|Post|Put|Delete|Patch)\(\s*"(\/[^"]*)"/g;
const URL_LITERAL = /["'`](?:https?:\/\/[A-Za-z0-9.\-:]+|\$\{[^}]+\})?(\/[A-Za-z0-9_\-{}:$.<>%]+(?:\/[A-Za-z0-9_\-{}:$.<>%]*)+)["'`?]/g;
const FILE_EXT = /\.(json|js|ts|tsx|jsx|css|scss|png|jpe?g|svg|gif|html?|ico|xml|ya?ml|txt|md|sh|py|java|kt|go|rb|jar|zip|csv|pdf|woff2?|map|lock|properties|sql)$/i;
const FS_ROOT = /^\/(usr|etc|tmp|var|dev|bin|sbin|home|opt|src|lib|node_modules|proc|sys|mnt|Users|private|app|data|config|run)\b/;

function joinRoute(base: string, sub: string): string {
  const b = base.replace(/\/+$/, '');
  const s = sub ? (sub.startsWith('/') ? sub : `/${sub}`) : '';
  return (b + s) || '/';
}

function all(re: RegExp, s: string, g = 1): string[] {
  const out: string[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[g] !== undefined) out.push(m[g]);
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  return out;
}

/** Adds what one file provides or consumes to `c`. */
export function extractContracts(path: string, text: string, c: Contracts): void {
  const lang = langOf(path);
  const b = baseName(path).toLowerCase();
  if (b === 'package.json') {
    try {
      const pkg = JSON.parse(text) as { name?: string; main?: string; module?: string; source?: string; types?: string; exports?: unknown };
      if (pkg.name && typeof pkg.name === 'string') {
        const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        const exp = typeof pkg.exports === 'string' ? pkg.exports : null;
        const entry = pkg.source || pkg.module || pkg.main || pkg.types || exp || null;
        c.npm.push({ name: pkg.name, dir, entry: entry ? entry.replace(/^\.\//, '') : null });
      }
    } catch {
      /* not JSON */
    }
    return;
  }
  if (b.endsWith('.avsc')) {
    try {
      const sch = JSON.parse(text) as { name?: string; namespace?: string };
      if (sch.name) c.schemas[sch.name.includes('.') ? sch.name : `${sch.namespace ? sch.namespace + '.' : ''}${sch.name}`] = path;
    } catch {
      /* not JSON */
    }
    return;
  }
  if (b.endsWith('.proto')) {
    const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(text)?.[1];
    const jpkg = /option\s+java_package\s*=\s*"([\w.]+)"/.exec(text)?.[1];
    for (const msg of all(/^\s*(?:message|enum|service)\s+(\w+)/gm, text)) {
      if (jpkg) c.schemas[`${jpkg}.${msg}`] = path;
      if (pkg) c.schemas[`${pkg}.${msg}`] = path;
    }
    return;
  }
  if ((lang === 'yaml' || lang === 'json') && /(^|\n)\s*["']?(openapi|swagger)["']?\s*:/.test(text)) {
    if (lang === 'yaml') {
      const m = /^paths:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/m.exec(text);
      if (m) {
        const indent = /^([ \t]+)\//m.exec(m[1])?.[1].length ?? 2;
        for (const p of all(new RegExp(`^[ \\t]{${indent}}["']?(\\/[^:"']*)["']?\\s*:`, 'gm'), m[1])) c.routes.push({ path: p, file: path });
      }
    } else {
      try {
        const doc = JSON.parse(text) as { paths?: Record<string, unknown> };
        for (const p of Object.keys(doc.paths || {})) c.routes.push({ path: p, file: path });
      } catch {
        /* not JSON */
      }
    }
    return;
  }
  if (isTestPath(path)) return;
  const refs = new Set<string>();
  if (lang === 'java' || lang === 'kotlin' || lang === 'groovy' || lang === 'scala') {
    const code = maskCode(text, lang, true);
    const isClient = /@FeignClient\b|@HttpExchange\b|@RegisterRestClient\b/.test(code);
    const classStart = /\b(class|interface)\s+\w+/.exec(code)?.index ?? 0;
    const head = code.slice(0, classStart);
    const base = /@RequestMapping\s*\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"]*)"/.exec(head)?.[1] ?? '';
    SPRING_MAP.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SPRING_MAP.exec(code))) {
      if (m.index < classStart) continue;
      const route = joinRoute(base, m[2] ?? '');
      if (isClient) refs.add(route);
      else if (route !== '/') c.routes.push({ path: route, file: path });
    }
  } else if (lang === 'ts' || lang === 'js') {
    const code = maskCode(text, lang, true);
    for (const p of all(EXPRESS_ROUTE, code)) c.routes.push({ path: p, file: path });
    const ctrl = NEST_CTRL.exec(code);
    if (ctrl) for (const p of all(NEST_ROUTE, code)) c.routes.push({ path: joinRoute(`/${ctrl[1].replace(/^\//, '')}`, p), file: path });
  } else if (lang === 'python') {
    for (const p of all(PY_ROUTE, text)) c.routes.push({ path: p, file: path });
    if (/\burlpatterns\b/.test(text)) for (const p of all(DJANGO_PATH, text)) c.routes.push({ path: `/${p.replace(/^\//, '')}`, file: path });
  } else if (lang === 'go') {
    for (const p of all(GO_ROUTE, text)) c.routes.push({ path: p, file: path });
  }
  if (lang !== 'other' && lang !== 'markdown' && lang !== 'text') {
    for (const p of all(URL_LITERAL, text)) {
      if (FILE_EXT.test(p) || FS_ROOT.test(p)) continue;
      refs.add(p);
    }
  }
  // A file's own routes are not references to another service.
  const own = new Set(c.routes.filter((r) => r.file === path).map((r) => r.path));
  const list = Array.from(refs).filter((r) => !own.has(r)).slice(0, 200);
  if (list.length) c.refs[path] = list;
}

// ---------------- matching ----------------

const GENERIC = new Set(['api', 'apis', 'v1', 'v2', 'v3', 'v4', 'v5', 'rest', 'health', 'healthz', 'livez', 'readyz', 'status', 'metrics', 'actuator', 'ping', 'version', 'info', 'login', 'logout', 'auth', 'oauth', 'token', 'admin', 'internal', 'public', 'private', 'static', 'assets', 'index', 'docs', 'swagger', 'openapi', 'graphql', 'search', 'list', 'create', 'update', 'delete', 'get', 'new', 'edit', 'id', 'me', 'user', 'users', 'test', 'debug', 'callback', 'webhook', 'webhooks', 'events', 'json', 'xml']);
const WILD = '*';

export function routeSegments(path: string): string[] {
  const p = path.replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '');
  return p
    .split('/')
    .filter(Boolean)
    .map((s) => (/^\{.*\}$|^:\w+|^<.*>$|^\$\{.*\}$|%[sdv]|^\*+$|^\{\}$|^\[.*\]$/.test(s) ? WILD : s.toLowerCase()));
}

/** Does a referenced path (possibly with a gateway prefix, or cut short by concatenation) hit a route? */
export function refMatchesRoute(ref: string, route: string): boolean {
  const L = routeSegments(ref);
  const R = routeSegments(route);
  if (R.length < 2 || L.length < 2) return false;
  const prefixOk = /\/["'`?]?$/.test(ref) || ref.endsWith('/');
  for (let s = 0; s < L.length; s++) {
    const tail = L.slice(s);
    if (tail.length > R.length) continue;
    if (tail.length < R.length && !prefixOk) continue;
    let statics = 0;
    let specific = false;
    let ok = true;
    for (let i = 0; i < tail.length; i++) {
      const a = tail[i];
      const b = R[i];
      if (a === WILD || b === WILD) continue;
      if (a !== b) {
        ok = false;
        break;
      }
      statics++;
      if (!GENERIC.has(a) && !/^\d+$/.test(a)) specific = true;
    }
    if (ok && statics >= 2 && specific) return true;
  }
  return false;
}

export interface RepoIndex {
  repo: string;
  paths: Set<string>;
  imports: Record<string, RawImports>;
  contracts: Contracts;
}

const JVM = new Set(['java', 'kotlin', 'scala', 'groovy']);
const JS_EXTS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js'];

export function linkRepos(repos: RepoIndex[]): Link[] {
  const links = new Map<string, Link>();
  const add = (c: [string, string], p: [string, string], via: Via, detail?: string) => {
    if (c[0] === p[0]) return;
    const key = `${c[0]}|${c[1]}|${p[0]}|${p[1]}|${via}`;
    if (!links.has(key)) links.set(key, { c, p, via, detail });
  };

  // Global JVM class and schema index.
  const fqn = new Map<string, Array<{ repo: string; path: string; via: Via }>>();
  const pkgClasses = new Map<string, Array<{ repo: string; simple: string; path: string }>>();
  const put = (k: string, v: { repo: string; path: string; via: Via }) => {
    const l = fqn.get(k) || [];
    if (l.length < 3) l.push(v);
    fqn.set(k, l);
  };
  const ownFqn = new Map<string, Set<string>>();
  for (const r of repos) {
    const own = new Set<string>();
    for (const [p, raw] of Object.entries(r.imports)) {
      if (!JVM.has(langOf(p)) || !raw.pkg) continue;
      const simple = baseName(p).replace(/\.[^.]+$/, '');
      own.add(`${raw.pkg}.${simple}`);
      put(`${raw.pkg}.${simple}`, { repo: r.repo, path: p, via: 'package' });
      const l = pkgClasses.get(raw.pkg) || [];
      l.push({ repo: r.repo, simple, path: p });
      pkgClasses.set(raw.pkg, l);
    }
    for (const [k, p] of Object.entries(r.contracts.schemas)) {
      own.add(k);
      put(k, { repo: r.repo, path: p, via: 'events' });
    }
    ownFqn.set(r.repo, own);
  }
  // npm packages and Go modules
  const npm = new Map<string, { repo: string; dir: string; entry: string | null; paths: Set<string> }>();
  const goMods: Array<{ repo: string; mod: string; root: string; paths: Set<string> }> = [];
  for (const r of repos) {
    for (const n of r.contracts.npm) if (!npm.has(n.name)) npm.set(n.name, { repo: r.repo, dir: n.dir, entry: n.entry, paths: r.paths });
    for (const [p, raw] of Object.entries(r.imports)) if (raw.goModule) goMods.push({ repo: r.repo, mod: raw.goModule, root: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '', paths: r.paths });
  }
  goMods.sort((a, b) => b.mod.length - a.mod.length);

  const resolveJs = (paths: Set<string>, base: string): string | null => {
    for (const e of JS_EXTS) if (paths.has(base + e)) return base + e;
    return null;
  };

  for (const r of repos) {
    const own = ownFqn.get(r.repo)!;
    const ownMods = new Set(goMods.filter((g) => g.repo === r.repo).map((g) => g.mod));
    for (const [file, raw] of Object.entries(r.imports)) {
      const lang = langOf(file);
      if (JVM.has(lang)) {
        const idents = new Set(raw.idents || []);
        for (const spec of raw.specs) {
          if (spec.endsWith('.*')) {
            const pkg = spec.slice(0, -2);
            for (const cl of pkgClasses.get(pkg) || []) if (cl.repo !== r.repo && idents.has(cl.simple)) add([r.repo, file], [cl.repo, cl.path], 'package', `${pkg}.${cl.simple}`);
            continue;
          }
          let name = spec.replace(/^static:/, '');
          for (let k = 0; k < 3 && name; k++) {
            if (own.has(name)) break;
            const hits = fqn.get(name);
            if (hits) {
              for (const h of hits) add([r.repo, file], [h.repo, h.path], h.via, name);
              break;
            }
            name = name.slice(0, Math.max(0, name.lastIndexOf('.')));
          }
        }
      } else if (lang === 'ts' || lang === 'js') {
        for (const spec of raw.specs) {
          if (spec.startsWith('.') || spec.startsWith('/')) continue;
          const parts = spec.split('/');
          const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
          const pkg = npm.get(name);
          if (!pkg || pkg.repo === r.repo) continue;
          const sub = parts.slice(spec.startsWith('@') ? 2 : 1).join('/');
          const prefix = pkg.dir ? `${pkg.dir}/` : '';
          const target = (sub && resolveJs(pkg.paths, prefix + sub)) || (pkg.entry && resolveJs(pkg.paths, prefix + pkg.entry.replace(/\.(m|c)?js$/, '')))
            || resolveJs(pkg.paths, `${prefix}src/index`) || resolveJs(pkg.paths, `${prefix}index`) || `${prefix}package.json`;
          add([r.repo, file], [pkg.repo, target], 'package', name);
        }
      } else if (lang === 'go') {
        for (const spec of raw.specs) {
          const m = goMods.find((g) => spec === g.mod || spec.startsWith(g.mod + '/'));
          if (!m || m.repo === r.repo || ownMods.has(m.mod)) continue;
          const dir = [m.root, spec.slice(m.mod.length).replace(/^\//, '')].filter(Boolean).join('/');
          const files = Array.from(m.paths).filter((p) => p.startsWith(dir + '/') && !p.slice(dir.length + 1).includes('/') && p.endsWith('.go') && !p.endsWith('_test.go')).slice(0, 3);
          for (const f of files) add([r.repo, file], [m.repo, f], 'package', spec);
        }
      }
    }
  }

  // HTTP: references in one repo to routes another repo serves.
  const routeIndex = new Map<string, Array<{ repo: string; path: string; file: string }>>();
  for (const r of repos) {
    for (const rt of r.contracts.routes) {
      for (const seg of new Set(routeSegments(rt.path))) {
        if (seg === WILD || GENERIC.has(seg) || /^\d+$/.test(seg)) continue;
        const l = routeIndex.get(seg) || [];
        l.push({ repo: r.repo, path: rt.path, file: rt.file });
        routeIndex.set(seg, l);
      }
    }
  }
  for (const r of repos) {
    for (const [file, refs] of Object.entries(r.contracts.refs)) {
      for (const ref of refs) {
        const cands = new Set<{ repo: string; path: string; file: string }>();
        for (const seg of routeSegments(ref)) for (const c of routeIndex.get(seg) || []) if (c.repo !== r.repo) cands.add(c);
        for (const c of cands) if (refMatchesRoute(ref, c.path)) add([r.repo, file], [c.repo, c.file], 'HTTP', c.path);
      }
    }
  }
  return Array.from(links.values());
}

/** Every component that depends, directly or indirectly, on one of `ids`. */
export function dependentsOf(deps: Map<string, string[]> | Record<string, string[]>, ids: Iterable<string>): Set<string> {
  const entries = deps instanceof Map ? Array.from(deps.entries()) : Object.entries(deps);
  const usedBy = new Map<string, string[]>();
  for (const [n, ds] of entries) for (const t of ds) {
    const l = usedBy.get(t) || [];
    l.push(n);
    usedBy.set(t, l);
  }
  const start = new Set(ids);
  const out = new Set<string>();
  const queue = Array.from(start);
  while (queue.length) {
    const id = queue.shift()!;
    for (const u of usedBy.get(id) || []) {
      if (!out.has(u) && !start.has(u)) {
        out.add(u);
        queue.push(u);
      }
    }
  }
  return out;
}

/** Services a pull request reaches through contracts. */
export function relatedFor(repo: string, changed: Set<string>, reach: Set<string>, links: Link[]): Related[] {
  const byRepo = new Map<string, Related>();
  const add = (name: string, dir: 'down' | 'up', hit: Related['hits'][number]) => {
    let r = byRepo.get(name);
    if (!r) {
      r = { repo: name, dirs: { down: false, up: false, linked: false }, hits: [], prs: [] };
      byRepo.set(name, r);
    }
    r.dirs[dir] = true;
    if (r.hits.length < 60 && !r.hits.some((h) => h.comp === hit.comp && h.from === hit.from)) r.hits.push(hit);
  };
  for (const l of links) {
    if (l.p[0] === repo && (changed.has(l.p[1]) || reach.has(l.p[1]))) {
      add(l.c[0], 'down', { comp: l.c[1], from: l.p[1], via: l.via, indirect: !changed.has(l.p[1]), detail: l.detail });
    }
    if (l.c[0] === repo && changed.has(l.c[1])) {
      add(l.p[0], 'up', { comp: l.p[1], from: l.c[1], via: l.via, indirect: false, detail: l.detail });
    }
  }
  return Array.from(byRepo.values()).sort((a, b) => b.hits.length - a.hits.length || a.repo.localeCompare(b.repo));
}

/** Cross-repository pull request references in a PR body: "owner/repo#12" or a pull request URL. */
export function extractPrRefs(body: string, selfRepo: string, webHost = 'github.com'): Array<{ repo: string; number: number }> {
  const out = new Map<string, { repo: string; number: number }>();
  const host = webHost.replace(/\./g, '\\.');
  const self = selfRepo.toLowerCase();
  const add = (repo: string, n: string) => {
    if (repo.toLowerCase() === self) return;
    const number = Number(n);
    if (!Number.isInteger(number) || number <= 0) return;
    out.set(`${repo.toLowerCase()}#${number}`, { repo, number });
  };
  const text = body || '';
  for (const m of text.matchAll(new RegExp(`https?://${host}/([A-Za-z0-9-]{1,39})/([A-Za-z0-9._-]{1,100})/pull/(\\d+)`, 'g'))) add(`${m[1]}/${m[2]}`, m[3]);
  for (const m of text.matchAll(/(?:^|[\s(\[,;:])([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})#(\d+)\b/g)) add(`${m[1]}/${m[2]}`, m[3]);
  return Array.from(out.values());
}
