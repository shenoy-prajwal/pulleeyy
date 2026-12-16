import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { parsePatch, symbolize } from '../server/analysis/diff.js';
import { isIgnoredPath, isTestPath, langOf } from '../server/analysis/files.js';
import { extractImports, resolveImports } from '../server/analysis/imports.js';
import { assignLayers } from '../server/analysis/layers.js';
import { parseDecls } from '../server/analysis/symbols.js';
import { readTarGz } from '../server/tarball.js';

const names = (src: string, lang: string) => parseDecls(lang, src).map((d) => `${d.qname}:${d.start}-${d.end}`);

describe('parseDecls', () => {
  it('finds Java classes, constructors and methods with their ranges', () => {
    const src = [
      'package com.example.orders;', //1
      '', //2
      'import java.util.List;', //3
      '', //4
      '@Service', //5
      'public class OrderService {', //6
      '  private final Repo repo;', //7
      '  public OrderService(Repo repo) {', //8
      '    this.repo = repo;', //9
      '  }', //10
      '  @Override', //11
      '  public List<Order> findAll(String q,', //12
      '      int limit) {', //13
      '    if (q == null) { return List.of(); }', //14
      '    return repo.find(q);', //15
      '  }', //16
      '  abstract void hook();', //17
      '}', //18
    ].join('\n');
    expect(names(src, 'java')).toEqual(['OrderService:6-18', 'OrderService.OrderService:8-10', 'OrderService.findAll:12-16', 'OrderService.hook:17-17']);
  });

  it('finds TypeScript classes, methods, functions and arrow functions', () => {
    const src = [
      "import { x } from './x';", //1
      'export class Cart {', //2
      '  private items: Item[] = [];', //3
      '  add(item: Item): void {', //4
      '    if (item) { this.items.push(item); }', //5
      '  }', //6
      '}', //7
      'export function total(c: Cart) {', //8
      '  return 0;', //9
      '}', //10
      'export const fmt = (n: number) => {', //11
      '  return `${n}`;', //12
      '};', //13
    ].join('\n');
    expect(names(src, 'ts')).toEqual(['Cart:2-7', 'Cart.add:4-6', 'total:8-10', 'fmt:11-13']);
  });

  it('finds nested Python definitions by indentation', () => {
    const src = ['import os', '', 'class Repo:', '    def get(self, k):', '        return k', '', '    def put(self):', '        pass', '', 'def main():', '    Repo()'].join('\n');
    expect(names(src, 'python')).toEqual(['Repo:3-8', 'Repo.get:4-5', 'Repo.put:7-8', 'main:10-11']);
  });

  it('finds Go functions and methods with receivers', () => {
    const src = ['package x', '', 'type Server struct {', '  a int', '}', '', 'func (s *Server) Start() error {', '  return nil', '}', '', 'func New() *Server {', '  return &Server{}', '}'].join('\n');
    expect(names(src, 'go')).toEqual(['Server:3-5', 'Server.Start:7-9', 'New:11-13']);
  });

  it('finds two levels of YAML keys', () => {
    const src = ['replicaCount: 2', 'resources:', '  limits:', '    cpu: 1', '  requests:', '    cpu: 500m', 'autoscaling:', '  enabled: true'].join('\n');
    expect(names(src, 'yaml')).toEqual(['replicaCount:1-1', 'resources:2-6', 'resources.limits:3-4', 'resources.requests:5-6', 'autoscaling:7-8', 'autoscaling.enabled:8-8']);
  });
});

describe('symbolize', () => {
  it('buckets diff lines by enclosing symbol and detects added symbols', () => {
    const base = ['class A {', '  void one() {', '    a();', '  }', '}'].join('\n');
    const head = ['class A {', '  void one() {', '    b();', '  }', '  void two() {', '    c();', '  }', '}'].join('\n');
    const patch = ['@@ -1,5 +1,8 @@', ' class A {', '   void one() {', '-    a();', '+    b();', '   }', '+  void two() {', '+    c();', '+  }', ' }'].join('\n');
    const syms = symbolize({
      path: 'A.java',
      lang: 'java',
      status: 'M',
      hunks: parsePatch(patch),
      head: { decls: parseDecls('java', head), lines: 8 },
      base: { decls: parseDecls('java', base), lines: 5 },
    });
    expect(syms.map((s) => [s.qname, s.kind, s.add, s.del])).toEqual([
      ['A.one', 'M', 1, 1],
      ['A.two', 'A', 3, 0],
    ]);
    expect(syms[0].lines[0]).toEqual({ t: 'meta', s: '@@ -2,3 +2,3 @@ A.one' });
  });

  it('falls back to the file when nothing is declared', () => {
    const syms = symbolize({ path: 'notes.txt', lang: 'text', status: 'M', hunks: parsePatch('@@ -1 +1 @@\n-a\n+b'), head: null, base: null });
    expect(syms.map((s) => [s.name, s.add, s.del])).toEqual([['notes.txt', 1, 1]]);
  });
});

describe('imports', () => {
  it('resolves relative JS/TS imports with extensions and index files', () => {
    const paths = new Set(['src/a.ts', 'src/b/index.tsx', 'src/c.ts', 'src/util.ts']);
    const infos = new Map([
      ['src/a.ts', extractImports('src/a.ts', "import b from './b';\nimport type { C } from \"./c.js\";\n// import x from './util'\nexport * from './util';")!],
    ]);
    expect(resolveImports(infos, paths).get('src/a.ts')).toEqual(['src/b/index.tsx', 'src/c.ts', 'src/util.ts']);
  });

  it('resolves Java imports, same-package references and wildcards', () => {
    const files: Record<string, string> = {
      'svc/src/main/java/com/ex/app/OrderService.java': 'package com.ex.app;\nimport com.ex.app.db.Repo;\nimport com.ex.app.util.*;\nclass OrderService { Repo r; Pricing p; Strings s; }',
      'svc/src/main/java/com/ex/app/Pricing.java': 'package com.ex.app;\nclass Pricing {}',
      'svc/src/main/java/com/ex/app/db/Repo.java': 'package com.ex.app.db;\nclass Repo {}',
      'svc/src/main/java/com/ex/app/util/Strings.java': 'package com.ex.app.util;\nclass Strings {}',
      'svc/src/main/java/com/ex/app/util/Unused.java': 'package com.ex.app.util;\nclass Unused {}',
    };
    const infos = new Map(Object.entries(files).map(([p, s]) => [p, extractImports(p, s)!]));
    expect(resolveImports(infos, new Set(Object.keys(files))).get('svc/src/main/java/com/ex/app/OrderService.java')).toEqual([
      'svc/src/main/java/com/ex/app/Pricing.java',
      'svc/src/main/java/com/ex/app/db/Repo.java',
      'svc/src/main/java/com/ex/app/util/Strings.java',
    ]);
  });

  it('resolves Python absolute and relative imports', () => {
    const files: Record<string, string> = {
      'pkg/__init__.py': '',
      'pkg/core.py': 'from .models import User\nfrom . import utils\nimport pkg.helpers',
      'pkg/models.py': '',
      'pkg/utils.py': '',
      'pkg/helpers.py': '',
    };
    const infos = new Map(Object.entries(files).map(([p, s]) => [p, extractImports(p, s)!]));
    expect(resolveImports(infos, new Set(Object.keys(files))).get('pkg/core.py')).toEqual(['pkg/helpers.py', 'pkg/models.py', 'pkg/utils.py']);
  });
});

describe('files and layers', () => {
  it('classifies paths', () => {
    expect(langOf('a/B.java')).toBe('java');
    expect(langOf('Dockerfile')).toBe('dockerfile');
    expect(isIgnoredPath('node_modules/x/index.js')).toBe(true);
    expect(isIgnoredPath('package-lock.json')).toBe(true);
    expect(isIgnoredPath('src/app.ts')).toBe(false);
    expect(isTestPath('src/test/java/com/x/FooTest.java')).toBe(true);
    expect(isTestPath('src/app.spec.ts')).toBe(true);
    expect(isTestPath('src/app.ts')).toBe(false);
  });

  it('groups a Java tree by package rather than by src/main/java', () => {
    const paths = [
      'src/main/java/com/ex/app/api/OrderController.java',
      'src/main/java/com/ex/app/api/RefundController.java',
      'src/main/java/com/ex/app/service/OrderService.java',
      'src/main/java/com/ex/app/model/Order.java',
      'src/main/java/com/ex/app/config/AppConfig.java',
      'src/test/java/com/ex/app/service/OrderServiceTest.java',
    ];
    const { layers, layerOf } = assignLayers(paths);
    expect(layers.map((l) => l.id).sort()).toEqual(['api', 'config', 'model', 'service']);
    expect(layerOf.get(paths[5])).toBe('service');
  });
});

describe('readTarGz', () => {
  it('streams files out of a gzipped tarball, stripping the top directory', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulleeyy-tar-'));
    const top = path.join(dir, 'owner-repo-abc123');
    fs.mkdirSync(path.join(top, 'src', 'deep', 'very-long-directory-name-to-force-extended-headers-in-the-archive-format-xx'), { recursive: true });
    fs.writeFileSync(path.join(top, 'README.md'), '# hi\n');
    const longFile = path.join(top, 'src', 'deep', 'very-long-directory-name-to-force-extended-headers-in-the-archive-format-xx', 'AndAVeryLongFileNameThatGoesPastOneHundredCharacters.ts');
    fs.writeFileSync(longFile, 'export const x = 1;\n'.repeat(200));
    const tgz = path.join(dir, 'a.tgz');
    execFileSync('tar', ['-czf', tgz, '-C', dir, 'owner-repo-abc123']);
    const seen: Record<string, number> = {};
    await readTarGz(Readable.toWeb(fs.createReadStream(tgz)) as ReadableStream<Uint8Array>, {
      want: () => true,
      onFile: (e, data) => {
        seen[e.path] = data.length;
      },
    });
    expect(seen['README.md']).toBe(5);
    expect(seen[path.relative(top, longFile)]).toBe(20 * 200);
  });
});

describe('extractPrRefs', () => {
  it('finds cross-repo references and URLs, skipping the PR\'s own repo', async () => {
    const { extractPrRefs } = await import('../server/analysis/contracts.js');
    const body = 'Depends on acme/web-storefront#236 and https://github.com/acme/mobile-app/pull/88.\nSee also acme/orders-api#5 and email a@b.c#1';
    expect(extractPrRefs(body, 'acme/orders-api')).toEqual([
      { repo: 'acme/mobile-app', number: 88 },
      { repo: 'acme/web-storefront', number: 236 },
    ]);
  });
});

describe('refMatchesRoute', () => {
  it('matches paths with params, gateway prefixes and concatenation, but not generic ones', async () => {
    const { refMatchesRoute } = await import('../server/analysis/contracts.js');
    expect(refMatchesRoute('/v1/orders/{id}/refunds', '/v1/orders/{orderId}/refunds')).toBe(true);
    expect(refMatchesRoute('/gateway/v1/orders/123/refunds', '/v1/orders/{orderId}/refunds')).toBe(true);
    expect(refMatchesRoute('"/v1/orders/"', '/v1/orders/{id}')).toBe(true);
    expect(refMatchesRoute('/api/v1/health', '/api/v1/health')).toBe(false);
    expect(refMatchesRoute('/v1/carts/1', '/v1/orders/{id}')).toBe(false);
  });
});

describe('summarizeComment', () => {
  it('rates explicit markers and keywords, and keeps the first sentence', async () => {
    const { summarizeComment } = await import('../server/analysis/risks.js');
    expect(summarizeComment('**Critical**: two concurrent refunds can exceed the total. Use SELECT FOR UPDATE.')).toMatchObject({ sev: 'high', summary: 'two concurrent refunds can exceed the total.' });
    expect(summarizeComment('nit: rename this variable')).toMatchObject({ sev: 'info', cat: 'Style' });
    expect(summarizeComment('This swallows the exception, so failures are lost.')).toMatchObject({ sev: 'medium', cat: 'Error handling' });
    expect(summarizeComment('Consider caching this lookup.').sev).toBe('low');
  });
});

describe('footnotesFor', () => {
  it('numbers description bullets and links the components and symbols they name', async () => {
    const { footnotesFor } = await import('../web/footnotes.js');
    const nodes = [
      { id: 'src/domain/RefundService.ts', name: 'RefundService', layer: 'domain', lang: 'ts', test: false, deps: [] },
      { id: 'src/shared/config.ts', name: 'config', layer: 'shared', lang: 'ts', test: false, deps: [] },
      { id: 'src/shared/logger.ts', name: 'logger', layer: 'shared', lang: 'ts', test: false, deps: [] },
    ];
    const changes = { 'src/domain/RefundService.ts': { status: 'M' as const, add: 3, del: 1, symbols: [{ name: 'refundPartial', qname: 'RefundService.refundPartial', kind: 'M' as const, type: 'method', add: 3, del: 1, lines: [] }] } };
    const body = 'Partial refunds.\n- Adds `refundPartial` to RefundService\n- Reads a new setting in `config`\n- Improves the logger output a bit\n- Nothing technical here';
    const { intro, notes } = footnotesFor(body, nodes, changes);
    expect(intro).toBe('Partial refunds.');
    expect(notes.map((f) => [f.n, f.comps, f.syms])).toEqual([
      [1, ['src/domain/RefundService.ts'], ['RefundService.refundPartial']],
      [2, ['src/shared/config.ts'], []],
      [3, [], []],
      [4, [], []],
    ]);
  });
});

describe('footnote text', () => {
  it('keeps underscores in code names and drops markdown emphasis', async () => {
    const { footnotesFor } = await import('../web/footnotes.js');
    const { notes } = footnotesFor('- New migration `0042_refund_lines` is **required** for _all_ tenants', [], {});
    expect(notes[0].text).toBe('New migration 0042_refund_lines is required for all tenants');
  });
});

describe('snapshot indexing', () => {
  it('replaces what a file contributed instead of duplicating it', async () => {
    const { indexFile, dropFile } = await import('../server/snapshot.js');
    const { emptyContracts } = await import('../server/analysis/contracts.js');
    const snap = { imports: {}, contracts: emptyContracts() } as Parameters<typeof indexFile>[0];
    const v1 = "import { Router } from 'express';\nconst router = Router();\nrouter.get('/v1/orders/:id', h);\nfetch('/v1/carts/1/items');";
    indexFile(snap, 'src/routes.ts', v1);
    indexFile(snap, 'src/routes.ts', v1);
    expect(snap.contracts.routes).toEqual([{ path: '/v1/orders/:id', file: 'src/routes.ts' }]);
    expect(snap.contracts.refs['src/routes.ts']).toEqual(['/v1/carts/1/items']);
    indexFile(snap, 'package.json', '{"name":"@acme/ui","main":"dist/index.js"}');
    dropFile(snap, 'src/routes.ts');
    dropFile(snap, 'package.json');
    expect(snap.contracts).toEqual(emptyContracts());
    expect(snap.imports).toEqual({});
  });
});
