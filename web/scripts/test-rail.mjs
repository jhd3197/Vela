import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';

// Rail and workspace navigation, checked against disposable app records in an
// isolated fixture. It never contacts a Vela server or a user's installed apps.
// The rail is the Vela mark, which shows the desk, then one list of the apps the
// user pinned (Ask and the Marketplace by default) and the other windows that are
// open, then All apps, and at the foot Settings, light or dark, and the account.
const web = fileURLToPath(new URL('..', import.meta.url));
const shots = fileURLToPath(new URL('../../docs/screenshots/rail', import.meta.url));
const server = await createServer({
  configFile: false,
  root: web,
  plugins: [react()],
  css: { preprocessorOptions: { scss: { api: 'modern' } } },
  server: { host: '127.0.0.1', port: 0 },
});
let browser;
try {
  await server.listen();
  const { port } = server.httpServer.address();
  const base = `http://127.0.0.1:${port}/scripts/fixtures/rail.html`;
  browser = await chromium.launch({
    headless: true,
    channel: process.env.VELA_BROWSER_CHANNEL || 'chrome',
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.addInitScript(() => localStorage.setItem('vela.welcome.v1', 'done'));
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await fs.mkdir(shots, { recursive: true });
  const shot = async (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });

  const noOverflow = async (label) => {
    const overflow = await page.evaluate(() => {
      const content = document.querySelector('.workspace-content');
      return {
        body: document.documentElement.scrollWidth - innerWidth,
        content: content ? content.scrollWidth - content.clientWidth : 0,
      };
    });
    assert.ok(overflow.body <= 1 && overflow.content <= 1, `${label}: ${JSON.stringify(overflow)}`);
  };

  // Nothing half-way through a transition while it is measured or pictured.
  const still = () =>
    page.addStyleTag({
      content:
        '*, *::before, *::after { animation: none !important; transition: none !important; }',
    });

  const groupNames = (selector) =>
    page
      .locator(`${selector} a, ${selector} button`)
      .evaluateAll((items) =>
        items.map((item) => item.querySelector('.rail-tip-name')?.textContent).filter(Boolean),
      );

  // An empty installation still exposes the fixed destinations and the default
  // pins: the Vela mark above, Ask and the Marketplace pinned, All apps under
  // them, Settings at the foot. No secondary "More" menu.
  await page.goto(`${base}?apps=empty`);
  await page.locator('.rail').waitFor();
  await page.locator('.rail-apps-group').first().waitFor();
  assert.deepEqual(
    await page
      .locator('.rail-apps-group[aria-label="Pinned apps"] a')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
    ['/ask', '/library'],
  );
  assert.equal(await page.locator('.rail-views').count(), 0, 'nothing is open');
  assert.equal(await page.getByRole('button', { name: 'More', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'All apps', exact: true }).count(), 1);
  assert.equal(await page.locator('.rail-home').getAttribute('aria-label'), 'Show the desk');
  // Settings, light or dark, then the avatar for whoever this Vela belongs to.
  assert.equal(await page.locator('.rail-foot button').count(), 3);
  const avatar = page.locator('.rail-avatar-item');
  await avatar.waitFor();
  assert.equal(await avatar.locator('.rail-avatar').innerText(), 'M');
  assert.equal(
    await avatar.getAttribute('aria-label'),
    'Marco · vela.marco.house — open General settings',
    'the avatar names who and which server, not just a letter',
  );
  // It is a real control: reachable by keyboard and opening Settings.
  assert.equal(
    await avatar.evaluate((node) => {
      node.focus();
      return document.activeElement === node;
    }),
    true,
    'the avatar takes focus',
  );
  // On a wide screen Settings is a window on the desk rather than a popup over
  // the page. It has a button on the rail already, so that is the one that says
  // it is open; it is not listed a second time.
  await avatar.click();
  await page.locator('.rail-foot .rail-item[data-state]', { hasText: 'Settings' }).waitFor();
  assert.equal(await page.locator('.rail-views').count(), 0, 'Settings is on the rail once');
  assert.equal(await page.getByRole('dialog', { name: 'Settings' }).count(), 0);
  await noOverflow('empty');

  // Many apps: the pinned tools stay put. Six of the apps have a process going,
  // which is something the server is doing and not a window here, so none of them
  // is on the rail.
  await page.goto(base);
  await page.locator('.rail-apps .rail-item').first().waitFor();
  assert.deepEqual(await groupNames('.rail-pins'), ['Ask', 'Marketplace']);
  assert.equal(await page.locator('.rail-views').count(), 0);

  // What is open joins the list after the pins, in the order it was opened, and
  // says which window is in front and which are behind it.
  await page.goto(`${base}?open=gamma,alpha,zeta`);
  await page.locator('.rail-views .rail-item').first().waitFor();
  await still();
  assert.deepEqual(await groupNames('.rail-pins'), ['Ask', 'Marketplace']);
  assert.deepEqual(await groupNames('.rail-views'), ['Gamma', 'Alpha', 'Zeta']);
  assert.deepEqual(
    await page
      .locator('.rail-views .rail-item')
      .evaluateAll((items) => items.map((item) => item.dataset.state)),
    ['open', 'open', 'front'],
  );
  assert.deepEqual(
    await page
      .locator('.rail-views .rail-item')
      .evaluateAll((items) => items.map((item) => item.innerText.trim().split('\n').pop())),
    ['Gamma, open', 'Alpha, open', 'Zeta, selected'],
    'and a screen reader hears it too',
  );
  const railWidth = await page.locator('.rail').evaluate((el) => el.getBoundingClientRect().width);
  assert.equal(Math.round(railWidth), 64);
  await noOverflow('many apps');
  await shot('rail-many-light');
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await shot('rail-many-dark');
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));

  // --- pin, unpin and reorder from the rail's own menus -------------------
  // An installed app's rail entry is a button that opens a window; only the
  // core tools are links. Both carry `.rail-item` and a tip.
  const openTile = (name) =>
    page.locator('.rail-views .rail-item', {
      has: page.locator(`.rail-tip-name:text-is("${name}")`),
    });
  const pinnedTile = (name) =>
    page.locator('.rail-pins .rail-item', {
      has: page.locator(`.rail-tip-name:text-is("${name}")`),
    });

  await openTile('Gamma').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pin to rail' }).click();
  await pinnedTile('Gamma').waitFor();
  assert.equal(await openTile('Gamma').count(), 0, 'a pinned app that is open is one entry');
  assert.equal(await pinnedTile('Gamma').getAttribute('data-state'), 'open', 'which says so');

  // Move it up, then unpin it: it goes back among the open ones, because its
  // window is still there.
  await pinnedTile('Gamma').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  const pinnedNames = () => groupNames('.rail-pins');
  const pinsAre = (names) =>
    page.waitForFunction(
      (want) =>
        JSON.stringify(
          [...document.querySelectorAll('.rail-pins .rail-tip-name')].map((tip) => tip.textContent),
        ) === want,
      JSON.stringify(names),
    );
  await pinsAre(['Ask', 'Gamma', 'Marketplace']);
  // Dragging does the same as the menu: Gamma dropped below the last pin
  // becomes the last pin.
  const lastPin = page.locator('.rail-pins [data-pin-id]').last();
  const lastBox = await lastPin.boundingBox();
  await pinnedTile('Gamma').dragTo(lastPin, {
    targetPosition: { x: lastBox.width / 2, y: lastBox.height - 2 },
  });
  await pinsAre(['Ask', 'Marketplace', 'Gamma']);
  assert.equal((await pinnedNames()).at(-1), 'Gamma', 'a dragged pin lands where it is dropped');
  assert.equal(
    await page.locator('.rail-pins .is-drop-before, .rail-pins .is-drop-after').count(),
    0,
    'the drop line goes away after the drop',
  );

  await pinnedTile('Gamma').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Unpin from rail' }).click();
  await openTile('Gamma').waitFor();
  assert.equal(await pinnedTile('Gamma').count(), 0, 'unpin removes it from the pinned group');

  // Landmarks and named controls: one nav, one main, no unnamed rail item, and
  // no empty header over a page that has nothing to put in one.
  const landmarks = await page.evaluate(() => ({
    rail: document.querySelector('nav.rail')?.getAttribute('aria-label'),
    mains: document.querySelectorAll('main.workspace-content').length,
    headers: document.querySelectorAll('header.workspace-header').length,
    unnamed: [...document.querySelectorAll('.rail-item')].filter((item) => !item.textContent.trim())
      .length,
  }));
  assert.deepEqual(landmarks, { rail: 'Vela', mains: 1, headers: 0, unnamed: 0 });

  // Keyboard: focus a rail app, then Tab moves through the rail. Hovering
  // reveals the tooltip that names the icon.
  const first = page.locator('.rail-views .rail-item').first();
  await first.hover();
  assert.equal(
    await first.locator('.rail-tip').evaluate((el) => getComputedStyle(el).opacity),
    '1',
    'hovering a rail icon reveals its name',
  );
  await first.focus();
  // A rail entry is a link or a button depending on what it opens, so identify
  // whatever has focus by the name it carries rather than by an href.
  const focusedName = () => page.evaluate(() => document.activeElement.textContent);
  const before = await focusedName();
  await page.keyboard.press('Tab');
  assert.notEqual(before, await focusedName(), 'Tab moves through the rail');

  // A short window keeps the utility controls reachable; the app list scrolls.
  await page.setViewportSize({ width: 1280, height: 380 });
  const reachable = await page.evaluate(() => {
    const last = [...document.querySelectorAll('.rail-foot button')].pop();
    return { bottom: last.getBoundingClientRect().bottom, height: innerHeight };
  });
  assert.ok(reachable.bottom <= reachable.height + 1, JSON.stringify(reachable));

  // 200% browser zoom on a 1366x900 window is a 683x450 layout viewport, which
  // is a phone's layout: the rail along the bottom, all of it on the screen.
  await page.setViewportSize({ width: 683, height: 450 });
  await page.locator('.topbar-phone').waitFor();
  await noOverflow('200% zoom');
  const zoomed = await page.locator('.rail').boundingBox();
  assert.ok(zoomed.y + zoomed.height <= 451 && zoomed.width >= 682, JSON.stringify(zoomed));

  // --- a phone ------------------------------------------------------------
  // The rail lies along the bottom, beside the content and never over it, with
  // no hamburger, and a pinned app is one tap away. The mark, search and the
  // bell are at the top.
  const railBelow = async (label) => {
    const place = await page.evaluate(() => {
      const rail = document.querySelector('.rail').getBoundingClientRect();
      const stage = document.querySelector('.workspace').getBoundingClientRect();
      return { top: rail.top, bottom: rail.bottom, width: rail.width, stage: stage.bottom };
    });
    const { width, height } = page.viewportSize();
    assert.ok(place.stage <= place.top + 1, `${label}: over the content ${JSON.stringify(place)}`);
    assert.ok(place.bottom <= height + 1 && place.width >= width - 1, JSON.stringify(place));
    assert.ok(place.bottom - place.top >= 44, `${label}: too thin for a thumb`);
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}?pins=ask,library,gamma`);
  await page.locator('.rail-apps a').first().waitFor();
  await still();
  assert.equal(await page.getByRole('button', { name: 'Open navigation' }).count(), 0);
  assert.equal(await page.locator('.topbar .rail-home').count(), 1, 'the mark is in the top bar');
  assert.equal(await page.locator('.rail .rail-home').count(), 0, 'and not on the rail as well');
  assert.equal(await page.locator('.topbar').getByRole('searchbox').count(), 1);
  await railBelow('home phone');
  await shot('home-phone-rail');
  await noOverflow('home phone');

  // A rail entry is named by the tip it carries.
  const railApp = (name) =>
    page.locator('.rail-apps .rail-item', {
      has: page.locator(`.rail-tip-name:text-is("${name}")`),
    });
  await railApp('Gamma').click();
  await page.locator('.appview').waitFor();
  await page.locator('.app-workspace .app-titlebar').waitFor();

  // The pinned Marketplace selects like any other page from a phone.
  await page.goto(base);
  await page.locator('.rail a[href="/library"]').click();
  await page.locator('.rail a[href="/library"][aria-current="page"]').waitFor();
  await railBelow('marketplace phone');
  await shot('library-phone-rail');

  // An app's page keeps one rail under it at phone widths, with no hamburger, so
  // All apps, Settings and the other apps stay one tap away. Its bar stands where
  // the top bar was, so there is one of those as well.
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto(`${base}?pins=ask,workspace,standalone`);
    await railApp('Workspace app').click();
    await page.locator('.app-workspace .app-titlebar').waitFor();
    assert.equal(await page.locator('.rail').count(), 1, `two rails at ${width}px`);
    assert.equal(await page.locator('.topbar').count(), 0, `two bars at ${width}px`);
    assert.equal(await page.getByRole('button', { name: 'Open navigation' }).count(), 0);
    assert.equal(await railApp('Workspace app').getAttribute('aria-current'), 'page');
    for (const name of ['All apps', 'Settings']) {
      assert.equal(
        await page.locator('.rail').getByRole('button', { name, exact: true }).count(),
        1,
        `${name} at ${width}px`,
      );
    }
    await railBelow(`hub app at ${width}px`);
    await noOverflow(`hub app at ${width}px`);
    if (width === 390) await shot('hub-app-phone-rail');

    await railApp('Standalone app').click();
    await page.locator('.appview-compact.appview-hosted').waitFor();
    assert.equal(await page.locator('.rail').count(), 1, `two rails at ${width}px`);
    assert.equal(await page.locator('.app-titlebar').count(), 1);
    // Closing an app goes back to where it was opened from: here, the other app.
    await page.getByRole('button', { name: 'Close Standalone app' }).click();
    await page.getByRole('button', { name: 'Close Workspace app' }).click();
    await page.locator('.topbar .rail-home').waitFor();
  }

  // An app whose page is on the stage is on the rail while it is, pinned or not,
  // and can be pinned from its own menu.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${base}?at=/app/workspace`);
  await page.locator('.app-titlebar').waitFor();
  assert.deepEqual(await groupNames('.rail-views'), ['Workspace app']);
  await page.getByRole('button', { name: 'App menu' }).click();
  await page.getByRole('menuitem', { name: 'Pin to rail' }).click();
  await pinnedTile('Workspace app').waitFor();
  assert.equal(await page.locator('.rail-views').count(), 0, 'and is still there once');

  // The shortcut sheet opens with ? and closes with Escape.
  await page.goto(base);
  await page.locator('.rail').waitFor();
  await page.locator('h1').first().click();
  await page.keyboard.press('Shift+Slash');
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor({ state: 'detached' });
  // Ctrl+1 opens the first pinned app — Ask — which then reads as selected.
  await page.keyboard.press('Control+1');
  await page.waitForFunction(
    () => document.querySelector('.rail a[href="/ask"]')?.getAttribute('aria-current') === 'page',
  );

  assert.deepEqual(errors, []);
  console.log(
    'PASS: default pins, what is open after them with its state, no process without a window, pin/unpin/reorder from the rail menus and by dragging, landmarks and named icons, keyboard focus, short-window reach, 200% zoom, a rail along the bottom of a phone and never over the content, and app pages keeping one rail and one bar at 390/320px',
  );
} finally {
  await browser?.close();
  await server.close();
}
