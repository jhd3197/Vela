import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import bundledThemes from './fixtures/bundled-themes.js';

const imported = JSON.parse(
  readFileSync(new URL('./fixtures/theme-valid.json', import.meta.url), 'utf8'),
);

export async function checkReadings(page) {
  const readings = page.locator('[data-readings="dark"]');
  assert.deepEqual(await readings.locator('.vela-stat-value').allTextContents(), ['0%', '—']);
  assert.equal(await readings.locator('.vela-stat-unit').count(), 0);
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
