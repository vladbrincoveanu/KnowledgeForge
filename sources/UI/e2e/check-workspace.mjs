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
  await context.route('**/*', (route) => {
    const req = route.request();
    const address = new URL(req.url());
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
