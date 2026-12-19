import { it, expect, describe } from 'vitest';
import { projectMap, type Source } from './project';
import { factsFor } from './evidence';
import { projectView, selectionLinks } from './view';
import { includePath, isTest } from './sourceFiles';
import { graphAnswer } from './questions';

const source = (path: string, ...imports: string[]): Source => ({
  path,
  language: path.endsWith('.py') ? 'python' : 'typescript',
  imports: imports.map((id, i) => ({ id, line: i + 1 })),
  symbols: [],
});
function scan(
  files: Source[],
  skipped = 0,
  aliases = new Map<string, string>(),
) {
  return projectMap(
    'acme/checkout',
    files,
    new Map(),
    new Map(),
    [],
    aliases,
    files.length,
    skipped,
    {
      eligible_sources: files.length + skipped,
      archive_files: files.length + skipped,
      test_files: 0,
      skipped_manifests: 0,
      syntax_warnings: 0,
    },
  );
}
describe('repository-wide map', () => {
  it('matches emitted JS paths without guessing among local candidates', () => {
    const links = (...targets: string[]) => {
      const m = scan([
        source('a/use.ts', '../b/data.js'),
        ...targets.map((p) => source(p)),
      ]);
      return m.relationships.components.map((e) => e.evidence?.target_file);
    };
    expect(links('b/data.ts')).toEqual(['b/data.ts']);
    expect(links('b/data.tsx')).toEqual(['b/data.tsx']);
    expect(links('b/data.ts', 'b/data.js')).toEqual(['b/data.js']);
    expect(links('b/data.ts', 'b/data.tsx')).toEqual([]);
    expect(links('b/data/index.ts')).toEqual([]);
    expect(isTest('src/test-d/ky.ts')).toBe(true);
  });
  it('prefers Python sibling modules, falling back to package attributes', () => {
    const user = source('a/mod/file.py');
    user.imports = [
      { id: '..utils', fallback: '..', line: 1 },
      { id: '..attr', fallback: '..', line: 2 },
    ];
    const m = scan([user, source('a/utils.py'), source('a/__init__.py')]);
    const files = m.components.flatMap((c) => c.files!);
    const targets = m.components.flatMap(
      (c) => c.imports?.map(([, i]) => c.files![i]) ?? [],
    );
    targets.push(...m.cross_imports.map(([, i]) => files[i]));
    expect(targets.sort()).toEqual(['a/__init__.py', 'a/utils.py']);
  });
  it('retains the final file and counts each directed import once', () => {
    const files = Array.from({ length: 600 }, (_, i) =>
      source('src/app/f' + i + '.ts'),
    );
    const m = scan([
      ...files,
      source('src/db/index.ts', '../app/f1'),
      source('src/app/last.ts', '../db', '../db/index'),
    ]);
    expect(m.metadata).toMatchObject({
      files_scanned: 602,
      partial: false,
      total_components: 2,
    });
    expect(m.components.flatMap((c) => c.files)).toHaveLength(602);
    expect(m.relationships.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: 'app',
          to: 'db',
          evidence: expect.objectContaining({
            references: 2,
            source_file: 'src/app/last.ts',
            target_file: 'src/db/index.ts',
          }),
        }),
        expect.objectContaining({ from: 'db', to: 'app' }),
      ]),
    );
    const paths = m.components.flatMap((c) => c.files!);
    expect(
      m.cross_imports.map(([from, to, line]) => [paths[from], paths[to], line]),
    ).toEqual([
      ['src/db/index.ts', 'src/app/f1.ts', 1],
      ['src/app/last.ts', 'src/db/index.ts', 1],
      ['src/app/last.ts', 'src/db/index.ts', 2],
    ]);
    const fileView = projectView('Code', m, [], 'checkout', 'app');
    const changed = fileView.byId.get('src/app/f1.ts')!;
    const node = {
      name: changed.name,
      ...selectionLinks(fileView, changed, m),
    };
    expect(graphAnswer('What calls this?', { node })).toContain(
      'src/db/index.ts',
    );
    const view = projectView('Component', m, [], 'checkout');
    expect(view.items).toHaveLength(2);
    expect(view.links).toHaveLength(2);
    expect(view.incoming.get('app')?.map((e) => e.from)).toEqual(['db']);
    expect(view.outgoing.get('app')?.map((e) => e.to)).toEqual(['db']);
    expect(projectView('Component', m, [], 'another').links).toEqual([]);
  });
  it('keeps imports as evidence without inventing actors, databases or external systems', () => {
    const m = scan([
      source('src/orders/api.py', 'orders.model', 'redis.asyncio', 'unknown'),
      source('src/orders/model.py', 'psycopg2'),
    ]);
    expect(m.system_context.external_dependencies).toEqual([]);
    expect(m.system_context.actors).toEqual([]);
    expect(m.relationships.components[0].evidence?.target_file).toBe(
      'src/orders/model.py',
    );
    expect(m.client_references.map((c) => c.to)).toEqual([
      'Redis',
      'PostgreSQL',
    ]);
    expect(m.containers).toHaveLength(0);
    expect(m.source_groups).toHaveLength(1);
  });
  it('does not invent links across Go packages, receivers or duplicate declarations', () => {
    const file = (
      path: string,
      goPackage: string,
      name: string,
      receiver?: string,
    ): Source => ({
      ...source(path),
      language: 'go',
      symbols: [
        {
          language: 'go',
          kind: 'function',
          line: 1,
          source: path,
          name,
          goPackage,
          receiver,
          calls: [],
        },
      ],
    });
    const main = file('cmd/main.go', 'main', 'run', 'server');
    main.symbols[0].calls = [
      { name: 'read', line: 3, receiver: 'server' },
      'write',
      'send',
      'save',
      'ping',
    ];
    const map = scan([
      main,
      file('cmd/api.go', 'main', 'read', 'server'),
      file('cmd/db.go', 'main', 'read', 'store'),
      file('cmd/send.go', 'other', 'send'),
      file('other/commands.go', 'main', 'write'),
      file('cmd/a.go', 'main', 'save'),
      file('cmd/b.go', 'main', 'save'),
      file('cmd/health.go', 'main', 'ping', 'db'),
    ]);
    expect(map.relationships.components).toMatchObject([
      {
        from: 'cmd/main',
        to: 'cmd/api',
        label: 'calls',
        evidence: {
          source_file: 'cmd/main.go',
          line: 3,
          target_file: 'cmd/api.go',
        },
      },
    ]);
    expect(map.cross_imports).toEqual([]);
  });
  it('reserves code symbols for a single component and records their local calls', () => {
    const file = source('checkout.py');
    file.symbols = ['submit', 'charge'].map((name, i) => ({
      name,
      kind: 'function',
      language: 'python',
      source: file.path,
      line: i + 1,
      calls: i ? [] : ['charge'],
    }));
    const other = source('mailer.py');
    other.symbols = [{ ...file.symbols[1], source: other.path }];
    const m = scan([file, other]);
    expect(m.components.map((c) => c.name)).toEqual(['checkout', 'mailer']);
    const code = projectView('Code', m, [], 'checkout', 'checkout');
    expect(code.items.map((n) => n.name)).toEqual(['submit', 'charge']);
    expect(code.links).toMatchObject([
      { from: 'submit', to: code.items[1].id },
    ]);
    expect(m.relationships.components).toEqual([]);
  });
  it('keeps actors, browser, server, database and implementation in distinct scopes', () => {
    const files = [
      source('server.py'),
      source('admin.ts'),
      source('web/ui.ts'),
    ];
    const m = projectMap(
      'acme/checkout',
      files,
      new Map([
        [
          'web',
          {
            name: 'web',
            description: 'Client',
            technology: 'TS',
            container_type: 'service',
            evidence: { source_file: 'compose.yml', line: 1 },
          },
        ],
      ]),
      new Map(),
      [],
      new Map(),
      3,
      0,
      {
        eligible_sources: 3,
        archive_files: 4,
        test_files: 0,
        skipped_manifests: 0,
        syntax_warnings: 0,
      },
      [
        ...factsFor('README.md', 'A debugging platform for developers'),
        ...factsFor(
          'server.py',
          "ROOT_URLCONF = 'routes'\nDATABASES = {\n 'ENGINE': 'django.db.backends.postgresql'\n}",
        ),
        ...factsFor('admin.ts', 'createRoot(admin)'),
        ...factsFor('web/ui.ts', "createRoot(app)\nbaseUrl = '/api/v1/'"),
      ],
    );
    const visible = (
      level: 'Context' | 'Container' | 'Component',
      owner = '',
    ) =>
      projectView(level, m, [], owner)
        .items.map((n) => n.name)
        .sort();
    expect(
      m.containers.find((u) => u.name === 'web')?.deployment?.source_file,
    ).toBe('compose.yml');
    expect(visible('Context')).toEqual(['Developer', 'checkout']);
    expect(visible('Container')).toEqual(['PostgreSQL', 'checkout', 'web']);
    expect(m.containers.find((u) => u.name === 'checkout')?.role).toBe(
      'Web application',
    );
    expect(m.relationships.containers).toMatchObject([
      { from: 'web', to: 'checkout' },
      { from: 'checkout', to: 'PostgreSQL' },
    ]);
    expect(visible('Component', 'web')).toEqual(['ui.ts']);
    expect(projectView('Component', m, [], 'web').items[0].id).toBe('web/ui');
    expect(visible('Component', 'checkout')).toEqual(['admin.ts', 'server.py']);
  });
  it('resolves absolute imports in Python applications and standalone scripts', () => {
    const files = [
      source('src/api/app/routes/foo.py', 'app.domain'),
      source('src/api/app/domain.py'),
      source('scripts/map_mcp.py', 'map_impact'),
      source('scripts/map_impact.py'),
    ];
    const m = projectMap(
      'example/tool',
      files,
      new Map([
        [
          'src/api',
          {
            name: 'api',
            technology: 'Python',
            description: 'API',
            container_type: 'service',
          },
        ],
      ]),
      new Map(),
      [],
      new Map(),
      4,
      0,
      {
        eligible_sources: 4,
        archive_files: 4,
        test_files: 0,
        skipped_manifests: 0,
        syntax_warnings: 0,
      },
    );
    const paths = m.components.flatMap((c) => c.files!);
    expect(
      m.cross_imports.map(([from, to]) => [paths[from], paths[to]]),
    ).toEqual([
      ['src/api/app/routes/foo.py', 'src/api/app/domain.py'],
      ['scripts/map_mcp.py', 'scripts/map_impact.py'],
    ]);
  });
  it('keeps unmatched frontend assets out of the web server', () => {
    const files = [
      source('src/app/server.py'),
      source('static/admin/index.ts'),
    ];
    files[1].symbols = [
      {
        source: files[1].path,
        kind: 'function',
        language: 'typescript',
        line: 1,
        name: 'render',
        calls: [],
      },
    ];
    const m = projectMap(
      'example/tool',
      files,
      new Map([
        [
          'src/app',
          {
            name: 'api',
            technology: 'Python',
            description: 'web',
            container_type: 'service',
          },
        ],
      ]),
      new Map(),
      [],
      new Map(),
      2,
      0,
      {
        eligible_sources: 2,
        archive_files: 2,
        test_files: 0,
        skipped_manifests: 0,
        syntax_warnings: 0,
      },
      factsFor('src/app/server.py', "ROOT_URLCONF = 'routes'"),
    );
    expect(m.containers.map((u) => u.name)).toEqual(['api']);
    expect(
      m.components.find((c) => c.source_file === 'static/admin/index.ts')
        ?.container,
    ).toBe(m.source_groups[0].name);
    expect(m.source_groups).toHaveLength(1);
  });
  it('distinguishes a browser entry point from shared render helpers', () => {
    const files = [
      source('src/app/server.py'),
      source('static/admin/init.ts'),
      source('static/lib/render.ts'),
    ];
    const m = projectMap(
      'example/tool',
      files,
      new Map(),
      new Map(),
      [],
      new Map([
        ['admin', 'static/admin'],
        ['lib', 'static/lib'],
      ]),
      3,
      0,
      {
        eligible_sources: 3,
        archive_files: 5,
        test_files: 0,
        skipped_manifests: 0,
        syntax_warnings: 0,
      },
      [
        ...factsFor('src/app/server.py', "ROOT_URLCONF = 'routes'"),
        ...factsFor('static/admin/init.ts', 'createRoot(app)'),
        ...factsFor('static/lib/render.ts', 'createRoot(el)'),
      ],
    );
    expect(m.containers.map((u) => u.name)).toEqual(['tool', 'static/admin']);
    expect(m.source_groups.map((u) => u.name)).toEqual([
      'Unassigned frontend sources',
    ]);
  });
  it('resolves workspace aliases and ignores unknown dependencies', () => {
    const m = scan(
      [source('main.ts', 'ui/widgets', './unknown'), source('web/widgets.ts')],
      0,
      new Map([['ui', 'web']]),
    );
    expect(m.relationships.components).toMatchObject([
      { from: 'main', to: 'web/widgets', label: 'imports' },
    ]);
  });
  it('marks size exclusions while indexing test files separately', () => {
    expect(isTest('src/cart.test.ts')).toBe(true);
    expect(includePath('tests/cart.py')).toBe(true);
    for (const path of [
      'vendor/main.ts',
      'app/.env',
      'app/.env.py',
      'node_modules/p/index.js',
      'static/foo.min.js',
    ])
      expect(includePath(path)).toBe(false);
    const m = scan([source('app/main.ts')], 3);
    expect(m.metadata.scan_summary).toBe('Partial scan · 1 of 4 source files');
    expect(m.metadata.partial).toBe(true);
  });
  it('summarizes high-degree nodes without inventing calls', () => {
    const answer = graphAnswer('What does it depend on?', {
      node: {
        name: 'svc',
        outgoing: Array.from({ length: 120 }, (_, i) => 'module' + i),
      },
    });
    expect(answer).toContain('and 114 more');
    expect(answer.length).toBeLessThan(140);
  });
});
