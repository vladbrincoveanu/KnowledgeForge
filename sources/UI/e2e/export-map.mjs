// Run the same production scanner on an archive in an isolated browser.
// All requests are fulfilled from the local build. No project code runs.
import { chromium, expect } from '@playwright/test';
import { existsSync, realpathSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';

const origin = 'https://workspace.invalid';
export async function serveBuild(target) {
  const root = resolve(
    process.env.KF_BUILD_DIR ||
      fileURLToPath(new URL('../dist', import.meta.url)),
  );
  const config = JSON.parse(
    await readFile(new URL('../vercel.json', import.meta.url), 'utf8'),
  );
  const csp = config.headers[0].headers.find(
    (h) => h.key === 'Content-Security-Policy',
  ).value;
  await target.route('**/*', async (r) => {
    const url = new URL(r.request().url());
    if (url.origin !== origin || r.request().method() !== 'GET')
      return r.abort();
    const path = resolve(
      root,
      ['/workspace', '/code-architecture'].includes(url.pathname)
        ? 'index.html'
        : '.' + url.pathname,
    );
    if (!path.startsWith(root + sep)) return r.abort();
    await r.fulfill({
      path,
      headers: { 'Content-Security-Policy': csp },
      ...(path.endsWith('.wasm') && { contentType: 'application/wasm' }),
    });
  });
}
export async function workspace(browser) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await serveBuild(page);
  await page.goto(origin + '/workspace');
  return page;
}
export async function extract(page, archive) {
  await page.getByRole('tab', { name: 'Local Folder' }).click();
  await page.locator('input[accept*="zip"]').setInputFiles(resolve(archive));
  await page.getByRole('button', { name: /^Extract/ }).click();
  const row = page.getByTestId('repo-row');
  await expect(row).toContainText(/Done|Failed/, { timeout: 310000 });
  await expect(row).toContainText('Done');
  const download = page.waitForEvent('download');
  await row.getByTitle('Download C4 JSON for MCP').click();
  return JSON.parse(await readFile(await (await download).path(), 'utf8'));
}
// Node resolves symlinks in the module URL, but may keep them in argv.
if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [archive, output] = process.argv.slice(2);
  if (!archive || !output)
    throw Error('Usage: node e2e/export-map.mjs repo.zip snapshot.json');
  const browser = await chromium.launch(
    process.env.KF_CHROME ? { channel: 'chrome' } : {},
  );
  try {
    const map = await extract(await workspace(browser), archive);
    await writeFile(output, JSON.stringify(map), { mode: 0o600 });
    console.error(map.metadata.scan_summary);
  } finally {
    await browser.close();
  }
}
