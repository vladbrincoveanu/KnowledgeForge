import { it, expect, describe } from 'vitest';
import { projectMap, type Source } from './project';
import { projectView } from './view';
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
    const view = projectView('Component', m, [], 'checkout');
    expect(view.items).toHaveLength(2);
    expect(view.links).toHaveLength(2);
    expect(view.incoming.get('app')?.map((e) => e.from)).toEqual(['db']);
    expect(view.outgoing.get('app')?.map((e) => e.to)).toEqual(['db']);
    expect(projectView('Component', m, [], 'another').links).toEqual([]);
  });
  it('keeps source evidence for actual client imports and internal Python packages', () => {
    const m = scan([
      source('src/orders/api.py', 'orders.model', 'redis.asyncio', 'unknown'),
      source('src/orders/model.py', 'psycopg2'),
    ]);
    expect(m.system_context.external_dependencies.map((c) => c.name)).toEqual([
      'Redis',
      'PostgreSQL',
    ]);
    expect(m.relationships.components[0].evidence?.target_file).toBe(
      'src/orders/model.py',
    );
    expect(m.relationships.context[0].evidence).toMatchObject({
      line: 2,
      source_file: 'src/orders/api.py',
    });
    const view = projectView('Context', m, [], '');
    expect(view.items).toHaveLength(3);
    expect(view.links).toHaveLength(2);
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
