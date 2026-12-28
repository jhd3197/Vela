// Disposable Vela with one hosted catalog listing; no real Vela data or hosted
// website is contacted.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const python =
  process.env.VELA_TEST_PYTHON ||
  path.join(root, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'vela-catalog-websites-'));
const index = path.join(temp, 'index.json');
const base = 'http://127.0.0.1:17734';
await fs.writeFile(
  index,
  JSON.stringify({
    schemaVersion: 2,
    releases: [],
    websites: [
      {
        id: 'torre',
        name: 'Torre',
        description: 'Learn chess on your phone.',
        url: 'https://torre.sh/',
        author: 'Juan Denis',
        category: 'games',
        color: '#264c3c',
      },
    ],
  }),
);
const server = spawn(python, ['scripts/serve-release-fixtures.py', '17734'], {
  cwd: root,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, VELA_TEST_CATALOG: index },
});
let output = '';
server.stderr.on('data', (chunk) => (output += chunk));
let browser;
async function removeTemporary() {
  if (
    path.dirname(temp) !== path.resolve(os.tmpdir()) ||
    !path.basename(temp).startsWith('vela-catalog-websites-')
  )
    throw new Error('Unexpected cleanup target');
  await fs.rm(temp, { recursive: true, force: true });
}

try {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(output);
    try {
      if ((await fetch(base + '/api/health')).ok) break;
    } catch {}
    if (i === 99) throw new Error(output);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({
    headless: true,
    channel: process.env.VELA_BROWSER_CHANNEL || 'chrome',
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const releaseCalls = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/releases/prepare')) releaseCalls.push(request.url());
  });
  await page.goto(base + '/library');
  const card = page.locator('.app-card').filter({ hasText: 'Torre' });
  await card.getByText('Hosted website').waitFor();
  await card.getByRole('button', { name: 'Get on phone' }).click();
  const details = page.getByRole('dialog', { name: 'Torre details' });
  assert.equal(await details.getByLabel('Website address').inputValue(), 'https://torre.sh/');
  assert.equal(
    await details.locator('svg title').textContent(),
    'Scan to open Torre on your phone',
  );
  await details.getByRole('button', { name: 'Add to Vela' }).click();
  await details.getByRole('button', { name: 'Add to Vela' }).waitFor({ state: 'hidden' });
  await details.getByRole('button', { name: 'Close details' }).click();
  await page.goto(base + '/library?tab=installed');
  await page.locator('.group-row').filter({ hasText: 'Torre' }).click();
  assert.equal(
    await page.getByRole('dialog').getByLabel('Website address').inputValue(),
    'https://torre.sh/',
  );
  assert.deepEqual(releaseCalls, []);
  console.log('Hosted website catalog: Discover, phone link, Vela connection passed.');
} finally {
  await browser?.close();
  server.kill();
  await new Promise((resolve) =>
    server.exitCode !== null ? resolve() : server.once('exit', resolve),
  );
  await removeTemporary();
}
