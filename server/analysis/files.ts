// File classification: language, whether to show a file at all, and whether it is a test.

const EXT_LANG: Record<string, string> = {
  java: 'java', kt: 'kotlin', kts: 'kotlin', scala: 'scala', groovy: 'groovy', gradle: 'groovy',
  ts: 'ts', tsx: 'ts', mts: 'ts', cts: 'ts', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', vue: 'js', svelte: 'js',
  py: 'python', go: 'go', rb: 'ruby', rs: 'rust', cs: 'csharp', php: 'php', swift: 'swift',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', m: 'objc', mm: 'objc',
  dart: 'dart', ex: 'elixir', exs: 'elixir', clj: 'clojure', lua: 'lua', r: 'r',
  sh: 'shell', bash: 'shell', zsh: 'shell', ps1: 'shell',
  yaml: 'yaml', yml: 'yaml', json: 'json', jsonc: 'json', toml: 'toml', ini: 'ini', cfg: 'ini', conf: 'ini',
  properties: 'properties', env: 'properties', xml: 'xml', html: 'html', htm: 'html', css: 'css', scss: 'css', less: 'css',
  md: 'markdown', mdx: 'markdown', rst: 'markdown', txt: 'text', sql: 'sql', graphql: 'graphql', gql: 'graphql',
  proto: 'proto', tf: 'hcl', hcl: 'hcl', tpl: 'template', j2: 'template', avsc: 'json',
};

const NAME_LANG: Record<string, string> = {
  dockerfile: 'dockerfile', makefile: 'make', jenkinsfile: 'groovy', 'pom.xml': 'xml', 'go.mod': 'gomod',
};

const CODE = new Set(['java', 'kotlin', 'scala', 'groovy', 'ts', 'js', 'python', 'go', 'ruby', 'rust', 'csharp', 'php', 'swift', 'c', 'cpp', 'objc', 'dart', 'elixir', 'clojure', 'lua', 'r']);

const IGNORED_DIRS = new Set([
  'node_modules', 'vendor', 'dist', 'build', 'target', 'out', '.git', '.idea', '.vscode', '__pycache__', '.gradle',
  '.next', '.nuxt', 'coverage', '.venv', 'venv', '.tox', 'bower_components', '.terraform', '.mvn',
]);

const BINARY_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'tif', 'tiff', 'svg', 'psd', 'woff', 'woff2', 'ttf', 'otf', 'eot',
  'zip', 'jar', 'war', 'ear', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'exe', 'dll', 'so', 'dylib', 'class', 'pyc',
  'o', 'a', 'lib', 'bin', 'dat', 'mp3', 'mp4', 'mov', 'avi', 'wav', 'ogg', 'webm', 'pdf', 'doc', 'docx', 'xls', 'xlsx',
  'ppt', 'pptx', 'keystore', 'jks', 'p12', 'pem', 'crt', 'der', 'map', 'snap', 'lockb', 'parquet', 'avro', 'db', 'sqlite',
]);

const LOCKFILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'poetry.lock', 'gemfile.lock', 'go.sum', 'cargo.lock',
  'composer.lock', 'pipfile.lock', 'gradle.lockfile', 'mix.lock', 'pubspec.lock', 'uv.lock', 'bun.lock',
]);

export function extOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1) : '';
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function langOf(path: string): string {
  const base = baseName(path).toLowerCase();
  if (NAME_LANG[base]) return NAME_LANG[base];
  if (base.startsWith('dockerfile')) return 'dockerfile';
  return EXT_LANG[extOf(path)] || 'other';
}

export function isCode(lang: string): boolean {
  return CODE.has(lang);
}

/** Files hidden from the globe unless the PR changes them. */
export function isIgnoredPath(path: string): boolean {
  const parts = path.split('/');
  for (let i = 0; i < parts.length - 1; i++) if (IGNORED_DIRS.has(parts[i])) return true;
  const base = parts[parts.length - 1].toLowerCase();
  if (LOCKFILES.has(base)) return true;
  if (base.endsWith('.min.js') || base.endsWith('.min.css')) return true;
  return BINARY_EXT.has(extOf(path));
}

export function isTestPath(path: string): boolean {
  const p = '/' + path.toLowerCase();
  return /\/(test|tests|__tests__|spec|specs|testing|e2e|it)\//.test(p)
    || /(\.|_|-)(test|spec)\.[a-z0-9]+$/.test(p)
    || /\/test_[^/]+\.py$/.test(p)
    || /(test|tests|it|spec)\.(java|kt|scala|groovy|cs|go)$/.test(p.replace(/_test\.go$/, 'test.go'));
}
