import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, flatten } from '../src/design/color.js';
import bundledThemes from './fixtures/bundled-themes.js';

const imported = JSON.parse(
  readFileSync(new URL('./fixtures/theme-valid.json', import.meta.url), 'utf8'),
);

// Wallpaper shows through the desk. Black is the darkest possible backing
// for a light card, even with dimming turned off.
async function checkDeskContrast(page, slug) {
  const { background, inks } = await page
    .locator('[data-readings="light"] .desk-frame')
    .evaluate((frame) => {
      document.body.dataset.desk = '';
      try {
        const context = document.createElement('canvas').getContext('2d');
        const inks = [
          '.vela-stat-caption',
          '.vela-stat-unit',
          '.vela-meter-label',
          '.vela-kv-label',
        ].map((selector) => {
          // Resolve color-mix and other browser colour formats into sRGB bytes.
          context.fillStyle = getComputedStyle(frame.querySelector(selector)).color;
          context.fillRect(0, 0, 1, 1);
          const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
          return { selector, color: 'rgb(' + [r, g, b].join(',') + ')' };
        });
        return { background: getComputedStyle(frame).backgroundColor, inks };
      } finally {
        delete document.body.dataset.desk;
      }
    });
  for (const { selector, color } of inks) {
    const ratio = contrast(color, flatten(background, '#000000'));
    assert.ok(
      ratio >= 4.5,
      `${slug} ${selector} on the translucent desk measured ${ratio.toFixed(2)}:1`,
    );
  }
}

export async function checkReadings(page) {
  const widgets = page.locator('[data-refreshing-widgets]');
  assert.equal(await widgets.getByRole('status').count(), 5);
  assert.equal(await widgets.getByRole('progressbar').count(), 0);
  assert.equal(await widgets.locator('.vela-bars').count(), 0);
  await widgets.getByRole('button', { name: 'Refresh widgets' }).click();
  await widgets.getByRole('progressbar', { name: 'Uploads' }).waitFor();
  assert.equal(await widgets.getByRole('progressbar').getAttribute('aria-valuenow'), '0');
  assert.equal(await widgets.getByRole('status').count(), 0);
  assert.equal(await widgets.locator('.vela-bars-plot span').count(), 9);
  assert.deepEqual(await widgets.locator('.vela-kv-value').allTextContents(), ['0', '0']);

  const readings = page.locator('[data-readings="dark"]');
  assert.deepEqual(await readings.locator('.vela-stat-value').allTextContents(), [
    '0%',
    '—',
    '12MB',
  ]);
  assert.deepEqual(await readings.locator('.vela-stat-unit').allTextContents(), ['MB']);
  assert.equal(
    await readings.getByRole('progressbar', { name: 'Sync' }).getAttribute('aria-valuenow'),
    '0',
  );
  assert.equal(await readings.getByRole('progressbar', { name: 'Waiting' }).count(), 0);
  assert.deepEqual(await readings.locator('.vela-kv-label').allTextContents(), [
    'Waiting',
    'Storage',
  ]);
  assert.deepEqual(await readings.locator('.vela-kv-value').allTextContents(), [
    '—',
    'Reading disk…',
  ]);
  await readings.getByText('Measuring…', { exact: true }).waitFor();

  const states = [...bundledThemes, imported];
  for (const theme of states) {
    for (const base of theme.bases) {
      const results = await page.evaluate(
        ([theme, base]) => {
          window.fixture.setThemeDocument(theme, base);
          return [...document.querySelectorAll('[data-readings]')].map((section) => {
            const style = getComputedStyle(section);
            // Have the browser resolve the token as a colour, just as it does for a fill.
            const probe = document.createElement('span');
            section.append(probe);
            const colors = ['accent', 'green', 'amber', 'red', 'cyan', 'neutral-600', 'amber'].map(
              (role) => {
                probe.style.color = 'var(--' + role + ')';
                return getComputedStyle(probe).color;
              },
            );
            probe.remove();
            const meters = [
              ...section.querySelectorAll(
                '[data-default-meter] .vela-meter, .vela-surface .vela-meter',
              ),
            ];
            return {
              base: section.dataset.readings,
              ground: style.getPropertyValue('--bg').trim(),
              tones: meters.map((meter) => meter.dataset.tone || null),
              fills: meters.map(
                (meter) =>
                  getComputedStyle(meter.querySelector('.vela-meter-fill')).backgroundColor,
              ),
              colors,
            };
          });
        },
        [theme, base],
      );
      for (const row of results) {
        const name = theme.slug + '/' + base + ' in ' + row.base;
        assert.deepEqual(row.tones, [null, 'green', 'amber', 'red', 'cyan', 'neutral', null], name);
        assert.deepEqual(row.fills, row.colors, name);
        const ground = theme.tokens[row.base]?.['--bg'];
        if (ground) assert.equal(row.ground, ground, name);
      }
      if (base === 'light' && theme !== imported) await checkDeskContrast(page, theme.slug);
    }
  }
  await page.evaluate(() => window.fixture.setThemeDocument(null, 'light'));
  assert.equal(
    await page.evaluate(() => document.documentElement.style.getPropertyValue('--bg')),
    '',
  );
  console.log(
    `PASS: zero and missing readings, nested surface tones and stock reset across ${states.length} themes`,
  );
}
