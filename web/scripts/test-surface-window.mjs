// Run from the hub root with the optional Playwright install in docs/TESTING.md.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer } from 'vite';

async function documentFixture(name) {
  const path = new URL('../../tests/fixtures/surface-v1/' + name + '.json', import.meta.url);
  return JSON.parse(await readFile(path, 'utf8'));
}

async function checkAgentServices(browser, origin) {
  const page = await browser.newPage();
  try {
    await page.route('**/api/app/**', (route) => route.fulfill({ json: {} }));
    await page.route('**/fixture-app.html', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<output></output><script>
          addEventListener('message', ({ data }) => {
            if (data.type === 'vela:init') {
              document.querySelector('output').textContent = JSON.stringify(data.system.services);
            }
          });
          parent.postMessage({ type: 'vela:ready', protocol: 1, features: ['system.info'] }, '*');
        </script>`,
      }),
    );
    await page.addInitScript(() => {
      if (window === window.top) {
        window.__velaAgentSession = {
          token: 'fixture',
          appId: 'example',
          installationId: 'example-install',
          appUrl: '/fixture-app.html',
          capabilities: ['storage', 'topbar', 'surfaces'],
        };
      }
    });
    await page.goto(origin + '/agent-host.html');
    const output = page.frameLocator('.agent-host-frame').locator('output');
    await output.waitFor({ state: 'visible', timeout: 10000 });
    const services = JSON.parse(await output.textContent());
    for (const operation of ['topbar.publish', 'surfaces.open']) {
      assert.deepEqual(
        services[operation],
        { version: 1, granted: true, available: false },
        operation,
      );
    }
    assert.deepEqual(services['storage.read'], { version: 1, granted: true, available: true });
  } finally {
    await page.close();
  }
}

const { online, stale, empty, degraded } = await documentFixture('status');
const desktop = await documentFixture('desktop');
const server = await createServer({
  configFile: false,
  root: fileURLToPath(new URL('../', import.meta.url)),
  cacheDir: 'node_modules/.vite-surface-window',
  optimizeDeps: { entries: ['scripts/fixtures/surface-window.html', 'agent-host.html'] },
  plugins: [react()],
  css: { preprocessorOptions: { scss: { api: 'modern' } } },
  server: { host: '127.0.0.1', port: 0 },
});
let browser;
try {
  await server.listen();
  const { port } = server.httpServer.address();
  browser = await chromium.launch({ channel: process.env.VELA_BROWSER_CHANNEL || 'chrome' });
  await checkAgentServices(browser, `http://127.0.0.1:${port}`);
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/scripts/fixtures/surface-window.html`, {
    timeout: 120000,
  });
  assert.deepEqual(errors, []);
  page.setDefaultTimeout(5000);
  const start = Date.parse(desktop.generatedAt);
  await page.clock.install({ time: start - 60000 });
  await page.clock.pauseAt(start);
  const set = (values, patch) =>
    page.evaluate(
      ([values, patch]) => {
        Object.assign(window.fixture, values);
        if (patch) window.fixture.render(patch);
      },
      [values, patch],
    );
  const advance = (ms) => page.clock.runFor(ms);
  const reads = () => page.evaluate(() => window.fixture.reads);
  const warning = page.locator('.remote-stale');
  const content = page.locator('.vela-surface');
  const poll = async (response, status = 0) => {
    await set({ response, status });
    await advance(4000);
  };

  await page.evaluate(() => window.fixture.openFromApp());
  await advance(250);
  assert.deepEqual(await page.evaluate(() => window.fixture.events), [
    ['patch', { bounds: { x: 10, y: 20, width: 900, height: 600 }, raise: true }],
    ['open', 'surface'],
  ]);

  // Updating the title after the first read must not bypass the refresh floor.
  await set({}, { window: { minimized: true } });
  assert.equal(await page.evaluate(() => window.fixture.probes), 0);
  await set(
    {
      response: {
        ...online,
        refresh: { every: 8 },
        expiresAt: new Date(start + 2000).toISOString(),
      },
    },
    { window: { minimized: false } },
  );
  await page.getByText('online', { exact: true }).waitFor();
  assert.equal(await warning.count(), 0);
  await advance(2000);
  await warning.filter({ hasText: 'out of date' }).waitFor();
  assert.match(await content.innerText(), /23%/);
  await advance(5999);
  assert.equal(await reads(), 1);
  await set({ response: degraded });
  await advance(1);
  await page.getByText('degraded', { exact: true }).waitFor();
  assert.equal(await warning.count(), 0);

  await poll(null, 504);
  await warning.filter({ hasText: 'Could not refresh' }).waitFor();
  assert.match(await content.innerText(), /degraded/i);
  await poll(stale);
  await warning.filter({ hasText: 'out of date' }).waitFor();
  assert.match(await content.innerText(), /\b0%/);
  await poll(empty);
  await page.getByText('No measurements yet').waitFor();
  assert.equal(await warning.count(), 0);

  await set({}, { window: { minimized: true } });
  await advance(8000);
  await set({ visible: false }, { window: { minimized: false } });
  await advance(4000);
  assert.equal(await reads(), 5);
  await set({ visible: true });
  await poll({ ...desktop, expiresAt: stale.expiresAt });
  await page.getByText('AMD EPYC').waitFor();
  await warning.waitFor();
  const dock = await page.locator('.vela-synth-taskbar').boundingBox();
  assert.ok(dock.y + dock.height <= (await warning.boundingBox()).y);
  const windows = page.locator('.vela-synth-window');
  assert.equal(await windows.count(), 5);
  await page.getByRole('button', { name: 'Minimize System' }).dispatchEvent('click');
  await page.locator('.vela-synth-task.is-minimized').waitFor();
  await set({}, { window: { minimized: true } });
  assert.equal(await content.isVisible(), false);
  await set({}, { window: { minimized: false } });
  await page.locator('.vela-synth-task.is-minimized').waitFor();
  assert.equal(await reads(), 6);
  await poll({ ...desktop, expiresAt: new Date(start + 70000).toISOString() });
  assert.equal(await reads(), 7);
  assert.equal(await windows.count(), 4);
  await page.locator('.vela-synth-task.is-minimized').dispatchEvent('click');
  await page.locator('.vela-synth-window.is-focused').getByText('AMD EPYC').waitFor();

  await poll({
    ...online,
    actions: [{ id: 'known' }],
    root: {
      type: 'stack',
      children: [
        { type: 'button', action: 'known', label: 'Known' },
        { type: 'button', action: 'missing', label: 'Missing' },
        { type: 'future' },
      ],
    },
  });
  await page.getByText('Cannot show this part.').waitFor();
  assert.equal(await content.getByRole('button').count(), 0);
  await poll({ ...online, surface: 2 });
  await page.getByText('a format this version cannot draw').waitFor();
  await poll(online);
  await page.getByText('online', { exact: true }).waitFor();
  await poll(null, 404);
  await page.getByRole('alert').waitFor();
  assert.equal(await content.count(), 0);
  await advance(8000);
  assert.equal(await reads(), 11);

  await set(
    {
      screen: true,
      status: 0,
      response: {
        captured_at: new Date(start).toISOString(),
        format: 'png',
        width: 1,
        height: 1,
        image_base64:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=',
      },
    },
    { id: 'two' },
  );
  await warning.filter({ hasText: 'seconds old' }).waitFor();
  await set({}, { window: { minimized: true } });
  await advance(3000);
  assert.equal(await page.evaluate(() => window.fixture.frames), 1);
  await set({ status: 404 }, { window: { minimized: false } });
  await advance(1000);
  await page.getByRole('alert').waitFor();
  assert.equal(await page.locator('img').count(), 0);
  await set({}, { id: 'three', available: false, unavailableReason: 'reinstalled' });
  await page.getByText('This app was reinstalled').waitFor();
  await advance(4000);
  assert.deepEqual(
    await page.evaluate(() => [window.fixture.probes, window.fixture.frames]),
    [2, 2],
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS: surface polling, expiry, recovery, window state, read-only rendering and removal',
  );
} finally {
  await browser?.close();
  await server.close();
}
