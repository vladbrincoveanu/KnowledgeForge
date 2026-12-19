import { describe, expect, it } from 'vitest';
import { deployments } from './deployments';
import { dependencyReview } from './dependencyReview';
import { buildMap } from './map';
import { includePath } from './sourceFiles';

function scan(entries: Record<string, string>) {
  const coverage = {
    eligible_sources: 0,
    test_files: 0,
    archive_files: 0,
    skipped_manifests: 0,
    syntax_warnings: 0,
  };
  const files = new Map(
    Object.entries(entries).map(([k, v]) => [k, new TextEncoder().encode(v)]),
  );
  const result = deployments(files, coverage);
  return { ...result, coverage };
}

describe('deployment evidence', () => {
  it('keeps logging aliases out of the scan and cites both depends_on forms', () => {
    const repeated = Array.from(
      { length: 15 },
      (_, i) => '  log' + i + ': {logging: *logs}',
    ).join('\n');
    const { units, links, coverage } = scan({
      'compose.yml': [
        'x-logging: &logs {driver: json-file}',
        'services:',
        '  web: {depends_on: [cache, unknown]}',
        '  jobs:',
        '    depends_on:',
        '      cache: {condition: service_healthy}',
        '  cache: {image: redis:7}',
        repeated,
      ].join('\n'),
    });
    expect(coverage.skipped_manifests).toBe(0);
    expect(units.size).toBe(18);
    expect(links.map((l) => [l.from, l.to, l.evidence?.line])).toEqual([
      ['web', 'cache', 3],
      ['jobs', 'cache', 6],
    ]);
    expect(units.get('cache')?.container_type).toBe('store');
  });

  it('preserves shared lines, respects local overrides and exports one incoming list', () => {
    const { units, roots, links, coverage } = scan({
      'compose.yml': [
        'x-shared: &base {depends_on: [db]}',
        'x-worker: &worker {depends_on: [cache]}',
        'services:',
        '  consumer: {<<: [*base, *worker], profiles: [full], environment: {KEY: hidden-marker}}',
        '  api: {<<: *base, depends_on: [cache]}',
        '  db: {image: postgres}',
        '  cache: {image: redis}',
      ].join('\n'),
    });
    expect(links.map((l) => [l.from, l.to, l.evidence?.line])).toEqual([
      ['consumer', 'db', 1],
      ['api', 'cache', 5],
    ]);
    const m = buildMap('test', [], roots, links, units, 0, 0, coverage);
    const review = dependencyReview(m, 'db');
    expect(review).toContain('[ ] consumer → db · depends_on · profiles full');
    expect(review).toContain('0 unrestricted · 1 profile-specific · 0 unknown');
    expect(dependencyReview(m, 'cache')).toContain(
      '1 unrestricted · 0 profile-specific',
    );
    expect(review).toContain('compose.yml L4');
    expect(review).toContain('compose.yml L1');
    expect(review).not.toContain('api → cache');
    expect(review).not.toContain('hidden-marker');
    expect(dependencyReview(m, 'api')).toContain('No incoming links');
  });

  it('reports bad input or cyclic merges without keeping a partial stack', () => {
    for (const data of [
      'services: [',
      'services: {db: {}, api: &loop {<<: *loop}}',
      'services: {api: {depends_on: *bad}}',
    ]) {
      const m = scan({ 'compose.yaml': data });
      expect(m.coverage.skipped_manifests).toBe(1);
      expect(m.units.size).toBe(0);
    }
  });

  it('does not associate a shared build directory with an arbitrary service', () => {
    const result = scan({
      'compose.yml': 'services: {one: {build: ./api}, two: {build: ./api}}',
      'api/package.json': '{}',
      'other/compose.yml': 'services: {extra: {}}',
    });
    expect(result.roots.has('api')).toBe(false);
    expect(result.units.has('extra')).toBe(false);
  });

  const api = `apiVersion: apps/v1
kind: Deployment
metadata: {name: api}
spec:
  template:
    metadata: {labels: {app: api}}
    spec:
      containers:
        - name: api
          env:
            - {name: STORE_ADDR, value: 'db:8080'}
            - {name: PASSWORD, value: hidden-marker}
            - {name: OTHER_URL, valueFrom: {secretKeyRef: {name: protected}}}
          envFrom: [{configMapRef: {name: common}}]`;
  const db = `apiVersion: v1
kind: Service
metadata: {name: db}
spec: {selector: {app: main}}
---
apiVersion: apps/v1
kind: StatefulSet
metadata: {name: store}
spec:
  template:
    metadata: {labels: {app: main}}
    spec: {containers: [{name: postgres, image: postgres:16}]}`;
  it('uses a matching Service selector, not repository examples or environment contents', () => {
    const m = scan({
      'k8s/api.yaml': api,
      'k8s/db.yaml': db,
      'extras/k8s/db.yaml': db,
      'demo/compose.yml': 'services: {test: {}}',
    });
    expect(m.units.size).toBe(2);
    expect(m.links).toMatchObject([
      {
        from: 'api',
        to: 'store',
        label: 'Configured endpoint',
        evidence: { source_file: 'k8s/api.yaml', line: 11 },
      },
    ]);
    expect(JSON.stringify([...m.units.values(), ...m.links])).not.toContain(
      'hidden-marker',
    );
    expect(includePath('repo/kubernetes-manifests/db.yaml')).toBe(true);
    expect(includePath('repo/unrelated/db.yaml')).toBe(false);
  });

  it('declines cross-namespace, ambiguous, external or indirect routes', () => {
    for (const entry of [
      db.replace('name: db', 'name: db, namespace: other'),
      db.replace('app: main', 'app: different'),
      db + '\n---\n' + db.split('---')[1].replace('name: store', 'name: other'),
    ]) {
      expect(
        scan({ 'k8s/frontend.yml': api, 'k8s/db.yml': entry }).links,
      ).toEqual([]);
    }
    for (const value of [
      'db.example.com:8080',
      'https://user@db',
      '$(DB_ADDRESS)',
    ])
      expect(
        scan({
          'k8s/frontend.yml': api.replace('db:8080', value),
          'k8s/db.yml': db,
        }).links,
      ).toEqual([]);
  });
});
