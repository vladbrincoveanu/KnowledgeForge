// Run against a deployed workspace with node e2e/check-workspace.mjs <base-url>.
import { chromium, expect } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const base = new URL(process.argv[2]);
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
    return route.continue();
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
  expect(map.relationships.components).toMatchObject([
    { from: 'submit', to: 'receipt' },
  ]);
  await page.getByRole('link', { name: 'Open architecture map' }).click();
  await page.getByRole('button', { name: 'Component', exact: true }).click();
  await page
    .getByTestId('map-node')
    .filter({ hasText: 'receipt' })
    .first()
    .click();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page
    .getByRole('button', { name: 'What calls this?', exact: true })
    .click();
  await expect(page.getByText('receipt is used by submit.')).toBeVisible();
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

test('cancelling the public archive request returns the queue to idle', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  let send;
  const paused = new Promise((r) => {
    send = r;
  });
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
  expect(map.relationships.context).toMatchObject([
    { from: 'shop', to: 'Stripe' },
  ]);
  await page.reload();
  await expect(row).toContainText('513 of 513');
  await page.getByRole('link', { name: 'Open architecture map' }).click();
  await page.getByRole('button', { name: 'Component', exact: true }).click();
  await expect(page.getByTestId('map-summary')).toContainText('2 components');
  const cards = page.getByTestId('map-node');
  await expect(cards).toHaveCount(2);
  expect((await cards.first().boundingBox()).width).toBeGreaterThan(150);
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByTestId('map-summary')).toContainText('2 components');
  await expect(page.getByTestId('data-row')).toHaveCount(2);
});
