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
    .locator('.react-flow__node')
    .filter({ hasText: 'receipt' })
    .first()
    .click();
  await page
    .getByRole('button', { name: 'What calls this?', exact: true })
    .click();
  await expect(page.getByText('receipt is used by submit.')).toBeVisible();
  await page.reload();
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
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

test('a large public archive yields a partial map that survives reload', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const sha = 'abcd'.repeat(10);
  const source = 'export function checkout() { return true }';
  const headers = { 'Access-Control-Allow-Origin': '*' };
  const entry = (path, size) => ({ path, size, type: 'blob', mode: '100644' });
  const tree = [
    entry('api/package.json', 100),
    entry('api/main.ts', source.length),
    entry('api/big.ts', 5 * 1024 * 1024),
    entry('api/missing.ts', 12),
  ];
  await context.route('**/api/github?*', (route) =>
    route.fulfill({ status: 413 }),
  );
  await context.route('https://api.github.com/**', (route) =>
    route.fulfill({ headers, json: { tree, sha, truncated: false } }),
  );
  const reads = [];
  await context.route('https://raw.githubusercontent.com/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    reads.push(path);
    return route.fulfill({
      headers,
      ...(path.endsWith('/main.ts') ? { body: source } : { status: 404 }),
    });
  });
  const page = await context.newPage();
  await page.goto(new URL('/workspace', base).href);
  await page.getByLabel('Repository URL').fill('https://github.com/acme/shop');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: /^Extract/ }).click();
  const row = page.getByTestId('repo-row');
  const summary = 'Partial scan · 1 of 3 eligible source files';
  await expect(row).toContainText(summary, { timeout: 15000 });
  expect(reads.sort()).toEqual([
    `/acme/shop/${sha}/api/main.ts`,
    `/acme/shop/${sha}/api/missing.ts`,
  ]);
  await page.reload();
  await expect(row).toContainText(summary);
  const download = page.waitForEvent('download');
  await row.getByTitle('Download C4 JSON for MCP').click();
  const map = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(map.metadata).toMatchObject({
    partial: true,
    files_scanned: 1,
    files_skipped: 2,
    coverage: { revision: sha, read_failures: 1, eligible_sources: 3 },
  });
  expect(map.components[0].source_file).toBe('api/main.ts');
});
