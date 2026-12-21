// Run against a deployed workspace with node e2e/check-workspace.mjs <base-url>.
import { chromium, expect } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { serveBuild } from './export-map.mjs';

// Without a URL, serve the local workspace build through Playwright.
const local = !process.argv[2];
const base = new URL(process.argv[2] || 'https://workspace.invalid');
const archive = Buffer.from(
  zipSync({
    'shop/compose.yaml': strToU8(
      'services:\n  shop:\n    build: .\n    depends_on: [cache]\n  cache:\n    image: redis\n',
    ),
    'shop/shop.ts': strToU8(
      'function submit(){ receipt() }\nfunction receipt() { return "private-code-marker" }\n',
    ),
    'shop/.env': strToU8('TEST=excluded-marker'),
  }),
);

test('a local archive stays in its own tab and yields a queryable map', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext();
  if (local) await serveBuild(context);
  const unexpected = [];
  const views = [];
  await context.route('**/*', (route) => {
    const req = route.request();
    const address = new URL(req.url());
    if (!local && address.href === base.origin + '/_vercel/insights/view') {
      views.push(req.postData());
      return route.fulfill();
    }
    if (
      req.method() !== 'GET' ||
      address.origin !== base.origin ||
      address.search ||
      address.pathname.startsWith('/api/')
    ) {
      unexpected.push(address.pathname);
      return route.abort();
    }
    return route.fallback();
  });
  const page = await context.newPage();
  await page.goto(new URL('/workspace', base).href);
  await page.getByRole('tab', { name: 'Local Folder' }).click();
  await page.locator('input[accept*="zip"]').setInputFiles({
    name: 'shop.zip',
    mimeType: 'application/zip',
    buffer: archive,
  });
  await page.getByRole('button', { name: /^Extract/ }).click();
  const download = page.waitForEvent('download');
  await page.getByTitle('Download C4 JSON for MCP').click({ timeout: 15000 });
  const data = await readFile(await (await download).path(), 'utf8');
  expect(data).not.toContain('private-code-marker');
  expect(data).not.toContain('excluded-marker');
  const map = JSON.parse(data);
  expect(map.relationships.containers).toMatchObject([
    { from: 'shop', to: 'cache' },
  ]);
  expect(map.relationships.components).toEqual([]);
  expect(map.components[0].calls).toMatchObject([
    { from: 'submit', to: 'receipt' },
  ]);
  await page.getByRole('link', { name: 'Open architecture map' }).click();
  const button = (name) => page.getByRole('button', { name, exact: true });
  await expect(page.getByTestId('system-context')).toBeVisible();
  await button('Explore containers').click();
  await expect(page.getByTestId('system-boundary')).toBeVisible();
  await page.getByTestId('map-node').filter({ hasText: 'cache' }).click();
  const review = page.waitForEvent('download');
  await button('Download dependency review').click();
  const brief = await readFile(await (await review).path(), 'utf8');
  expect(brief).toContain('[ ] shop → cache · depends_on');
  expect(brief).toContain('compose.yaml L4');
  expect(brief).not.toContain('private-code-marker');
  expect(brief).not.toContain('excluded-marker');
  await page.getByTestId('map-node').filter({ hasText: 'shop' }).click();
  await button('Explore components').click();
  await button('Explore code').click();
  await page
    .getByTestId('map-node')
    .filter({ hasText: 'receipt' })
    .first()
    .click();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page
    .getByRole('button', { name: 'What calls this?', exact: true })
    .click();
  await expect(
    page.getByText('Incoming links to receipt from submit.'),
  ).toBeVisible();
  await button('Back').click();
  await expect(button('Component')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Container scope')).toHaveValue('shop');
  await button('Back').click();
  await expect(button('Container')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.arch-inspector-title h2')).toHaveText('shop');
  await button('MCP').click();
  await expect(page.getByRole('dialog')).toContainText('review_diff');
  await button('Close MCP setup').click();
  expect(new URL(page.url()).search).toBe('');
  await page.reload();
  await expect(page.getByTestId('map-node').first()).toBeVisible();
  const other = await context.newPage();
  await other.goto(new URL('/code-architecture', base).href);
  await expect(
    other.getByText('Scan a repository to explore its systems and components.'),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Workspace', exact: true }).click();
  await page.getByRole('button', { name: 'Clear All' }).click();
  await page.reload();
  await expect(page.getByText('No repositories queued')).toBeVisible();
  expect(unexpected).toEqual([]);
  // Page views may name the page, never the scanned project.
  if (!local) expect(views.length).toBeGreaterThan(0);
  expect(views.join()).not.toMatch(/shop|cache|receipt|marker/);
});

test('file evidence follows emitted JS paths, CommonJS expressions and deferred Python imports', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  if (local) await serveBuild(page);
  await page.goto(new URL('/workspace', base).href);
  await page.getByRole('tab', { name: 'Local Folder' }).click();
  const buffer = Buffer.from(
    zipSync({
      'app/src/entry.ts': strToU8("export {run} from './run.js';"),
      'app/src/run.ts': strToU8('export function run() {}'),
      'app/lib/index.js': strToU8("module.exports = require('./task').exec;"),
      'app/lib/task.js': strToU8('exports.exec = () => {};'),
      'app/pkg/__init__.py': strToU8(''),
      'app/pkg/main.py': strToU8(
        'def load():\n    from . import job as helper\n    return helper\n',
      ),
      'app/pkg/job.py': strToU8('def run(): pass\n'),
    }),
  );
  await page
    .locator('input[accept*="zip"]')
    .setInputFiles({ name: 'app.zip', mimeType: 'application/zip', buffer });
  await page.getByRole('button', { name: /^Extract/ }).click();
  const downloading = page.waitForEvent('download');
  await page.getByTitle('Download C4 JSON for MCP').click({ timeout: 15000 });
  const data = JSON.parse(
    await readFile(await (await downloading).path(), 'utf8'),
  );
  const all = data.components.flatMap((c) => c.files);
  const localEdges = data.components.flatMap((c) =>
    (c.imports ?? []).map(([a, b, n]) => [c.files[a], c.files[b], n]),
  );
  const cross = data.cross_imports.map(([a, b, n]) => [all[a], all[b], n]);
  expect([...localEdges, ...cross].sort()).toEqual([
    ['lib/index.js', 'lib/task.js', 1],
    ['pkg/main.py', 'pkg/job.py', 2],
    ['src/entry.ts', 'src/run.ts', 1],
  ]);
});

test('cancelling the public archive request returns the queue to idle', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  let send;
  const paused = new Promise((r) => {
    send = r;
  });
  if (local) await serveBuild(page);
  await page.route('**/api/github?*', async (route) => {
    await paused;
    await route.abort().catch(() => {});
  });
  await page.goto(new URL('/workspace', base).href);
  await page.getByRole('button', { name: 'superplanehq/superplane' }).click();
  await expect(page.getByLabel('Repository URL')).toHaveValue(
    'https://github.com/superplanehq/superplane',
  );
  await page.getByText('Use an example repository').click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: /^Extract/ }).click();
  await page.getByRole('button', { name: 'Cancel scan' }).click();
  send();
  await expect(page.getByText('Scan cancelled')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Extract/ })).toBeEnabled();
});

test('a project with over 500 files keeps its last import and readable C4 scope', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const files = {
    'shop/package.json': strToU8('{"name":"shop"}'),
    'shop/src/cart/index.ts': strToU8('export function order() {}'),
    'shop/src/payments/last.ts': strToU8(
      "import {order} from '../cart';\nimport Stripe from 'stripe';",
    ),
    'shop/tests/fake.ts': strToU8("import Redis from 'ioredis';"),
  };
  for (let i = 0; i < 510; i++)
    files['shop/src/cart/f' + i + '.ts'] = strToU8(
      'export const f' + i + ' = ' + i,
    );
  if (local) await serveBuild(page);
  await page.route('**/api/github?*', (route) =>
    route.fulfill({
      body: Buffer.from(zipSync(files)),
      contentType: 'application/zip',
    }),
  );
  await page.goto(new URL('/workspace', base).href);
  await page.getByLabel('Repository URL').fill('https://github.com/acme/shop');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: /^Extract/ }).click();
  const row = page.getByTestId('repo-row');
  await expect(row).toContainText('513 of 513', { timeout: 8500 });
  const download = page.waitForEvent('download');
  await row.getByTitle('Download C4 JSON for MCP').click();
  const map = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(map.metadata.partial).toBe(false);
  expect(map.relationships.components).toMatchObject([
    { from: 'payments', to: 'cart', label: 'imports' },
  ]);
  expect(map.relationships.context).toEqual([]);
  expect(map.containers).toEqual([]);
  expect(map.client_references).toMatchObject([
    { from: 'payments', to: 'Stripe' },
  ]);
  await page.reload();
  await expect(row).toContainText('513 of 513');
  await page.getByRole('link', { name: 'Open architecture map' }).click();
  await page.getByRole('button', { name: 'Explore containers' }).click();
  await page.getByRole('button', { name: 'Browse source modules' }).click();
  await expect(page.getByTestId('map-summary')).toContainText('2 modules');
  const cards = page.getByTestId('map-node');
  await expect(cards).toHaveCount(2);
  expect((await cards.first().boundingBox()).width).toBeGreaterThan(150);
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByTestId('map-summary')).toContainText('2 modules');
  await expect(page.getByTestId('data-row')).toHaveCount(2);
});

test('browser rescans skip API polling and storage quota preserves earlier maps', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  if (local) await serveBuild(page);
  const statusRequests = [];
  await page.route('**/api/v1/**', (r) => {
    statusRequests.push(r.request().url());
    return r.abort();
  });
  await page.addInitScript(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'kf.maps.1' && JSON.parse(value).length > 1)
        throw new DOMException('Full', 'QuotaExceededError');
      save.call(this, key, value);
    };
  });
  await page.clock.install();
  await page.route('**/api/github?*', (r) =>
    r.fulfill({ body: archive, contentType: 'application/zip' }),
  );
  await page.goto(new URL('/workspace', base).href);
  const add = async (name) => {
    await page
      .getByLabel('Repository URL')
      .fill('https://github.com/acme/' + name);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: /^Extract/ }).click();
    await expect(
      page.getByTestId('repo-row').filter({ hasText: 'acme/' + name }),
    ).toContainText('Done', { timeout: 10000 });
  };
  await add('first');
  let release;
  const pause = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    '**/api/github?*',
    async (r) => {
      await pause;
      await r.fallback();
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Rescan', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cancel scan' })).toBeVisible();
  await page.clock.fastForward(3500);
  release();
  await expect(page.getByTestId('repo-row')).toContainText('Done');
  await add('second');
  const notice = await page
    .getByTestId('repo-row')
    .filter({ hasText: 'acme/second' })
    .innerText();
  await page.reload();
  await expect(page.getByTestId('repo-row')).toContainText('acme/first');
  expect(statusRequests).toEqual([]);
  expect(notice).toContain('Download before reloading');
});

test('malformed tab history does not prevent a new scan', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  if (local) await serveBuild(page);
  await page.addInitScript(() =>
    sessionStorage.setItem('kf.maps.1', '[null,{"map":{}}]'),
  );
  await page.goto(new URL('/workspace', base).href);
  await expect(page.getByText('No repositories queued')).toBeVisible();
});

test('a pinned multi-service scan keeps scope and follows calls across Go files', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  if (local) await serveBuild(page);
  const sha = 'a'.repeat(40);
  const repo = 'https://github.com/acme/shop';
  const files = {
    'shop/README.md': strToU8(
      '# Shop\nUsers can browse products, add them to the cart and purchase them.',
    ),
    'shop/compose.yaml': strToU8(
      'services:\n  frontend:\n    build: ./web\n    depends_on: [catalog]\n  catalog:\n    build: ./catalog\n',
    ),
    'shop/web/go.mod': strToU8('module example.org/web\n'),
    'shop/web/handlers.go': strToU8(
      'package main\nimport price "example.org/web/money"\ntype server struct{}\nfunc (s *server) home(cb func(price int)) {\n s.products()\n price.Sum()\n}\nfunc other(price server) { price.Sum() }\nfunc local() { price := server{}; price.Sum() }\nfunc localType(v any) { switch price := v.(type) { case server: price.Sum() } }\nfunc (server) Sum() {}\n',
    ),
    'shop/web/rpc.go': strToU8(
      'package main\nfunc (s *server) products() {}\n',
    ),
    'shop/web/money/math.go': strToU8('package money\nfunc Sum() {}\n'),
    'shop/catalog/main.go': strToU8('package main\nfunc products() {}\n'),
  };
  for (let i = 0; i < 34; i++)
    files['shop/tools/tool' + i + '.py'] = strToU8('pass\n');
  let revision = 'b'.repeat(40);
  await page.route('**/api/github?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('repo')).toBe('acme/shop');
    expect(params.get('revision')).toBe(sha);
    // GitHub records the commit as the archive's end-of-directory comment.
    const zip = Buffer.from(zipSync(files));
    zip.writeUInt16LE(revision.length, zip.length - 2);
    await route.fulfill({
      contentType: 'application/zip',
      body: Buffer.concat([zip, Buffer.from(revision)]),
    });
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const title = page.locator('.arch-inspector-title h2');
  await page.goto(new URL('/workspace', base).href);
  await page.getByLabel('Repository URL').fill(repo + '/tree/' + sha);
  await button('Add').click();
  await page.getByRole('button', { name: /^Extract/ }).click();
  await expect(page.getByTestId('repo-row')).toContainText(
    'could not be verified',
  );
  revision = sha;
  await page.getByRole('button', { name: /^(Extract|Rescan|Retry)/ }).click();
  await page.getByRole('link', { name: 'Open architecture map' }).click();
  await expect(page.getByTestId('system-context')).toContainText('Shopper');
  await button('Component').click();
  await expect(page.getByLabel('Container scope')).toHaveValue('frontend');
  await expect(title).toHaveText('handlers.go');
  await expect(page.getByTestId('map-summary')).toContainText(
    '3 components · 2 connections',
  );
  await button('Explore code').click();
  await expect(title).toHaveText('home');
  await button('calls products rpc.go').click();
  await expect(title).toHaveText('products');
  await expect(page.getByRole('link', { name: /rpc.go L2/ })).toHaveAttribute(
    'href',
    repo + '/blob/' + sha + '/web/rpc.go#L2',
  );
  await expect(button('called by home handlers.go')).toBeVisible();
  await button('Back').click();
  await expect(title).toHaveText('home');
  await button('calls Sum math.go').click();
  await expect(title).toHaveText('Sum');
  await expect(page.getByTestId('map-summary')).toContainText(
    '1 symbol · 1 connection',
  );
  await page.getByLabel('Container scope').selectOption('catalog');
  await expect(button('Code')).toHaveAttribute('aria-pressed', 'true');
  await expect(title).toHaveText('products');
  await button('Component').click();
  await expect(title).toHaveText('main.go');
  await button('Container').click();
  await expect(title).toHaveText('catalog');
  await button('Portfolio').click();
  await button('frontend').click();
  await expect(title).toHaveText('frontend');
});
