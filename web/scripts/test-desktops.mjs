import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';

// Desktops against a real engine: creating one, arranging and dressing it
// separately from the first, keeping the choice per device, and keeping
// installed apps out of it. It runs on a disposable data directory, so it never
// touches the user's own desk or installed apps.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const python =
  process.env.VELA_TEST_PYTHON ||
  path.join(root, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const port = 17716;
const server = spawn(python, ['scripts/serve-release-fixtures.py', String(port)], {
  cwd: root,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
const base = `http://127.0.0.1:${port}`;
let output = '',
  browser;
server.stderr.on('data', (data) => {
  output += data;
});
server.on('error', (error) => {
  output += error.message;
});

/**
 * A right-click on bare wallpaper. Sent to the desk element itself, because a
 * full board can leave no bare spot to aim the mouse at.
 */
async function rightClickWallpaper(page) {
  await page.locator('.desk').evaluate((desk) => {
    const box = desk.getBoundingClientRect();
    desk.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: box.left + box.width / 2,
        clientY: box.top + 8,
      }),
    );
  });
}

const labels = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.desk-frame')].map((frame) => frame.getAttribute('aria-label')),
  );

/** Wait until the board on screen is the one expected. Switching desktops
    replaces the board, and the name in the top bar changes first, so waiting
    for "a frame" would read the previous desktop's. */
const waitForLabels = (page, expected) =>
  page.waitForFunction(
    (want) =>
      JSON.stringify(
        [...document.querySelectorAll('.desk-frame')].map((frame) =>
          frame.getAttribute('aria-label'),
        ),
      ) === want,
    JSON.stringify(expected),
  );

/** The desktop the top bar says this is. It writes the name only once there is
    another one to tell it from, and always says it to a screen reader. */
const DESKTOP_MENU = '.topbar .desktop-switcher-button';
const desktopName = async (page) =>
  (await page.locator(`${DESKTOP_MENU} .sr-only`).textContent()).split(' — ')[0];

const waitForDesktop = (page, name) =>
  page.waitForFunction(
    ([trigger, expected]) =>
      document.querySelector(`${trigger} .sr-only`)?.textContent.split(' — ')[0] === expected,
    [DESKTOP_MENU, name],
  );

/** The wallpaper menu, opened the way it is: a right-click on bare wallpaper. */
async function openDeskMenu(page) {
  await rightClickWallpaper(page);
  await page.getByRole('menu', { name: 'Desk options' }).waitFor();
}

/** The desktop menu in the top bar. */
async function openMenu(page) {
  await page.locator(DESKTOP_MENU).click();
  await page.locator('.desktop-menu').waitFor();
}

/** Wait until this many windows are drawn. One that was put away, or that
    another covers, keeps its place in the page with its app still running in
    it, so what counts is what can be seen. */
const windowsShown = (page, count) =>
  page.waitForFunction(
    (want) =>
      [...document.querySelectorAll('.window-frame')].filter((frame) =>
        frame.checkVisibility({ visibilityProperty: true }),
      ).length === want,
    count,
  );

/** Wait for something only the server can say. */
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the server never got there');
}

/** What the rail has a window for: a pin, an icon that is there because the
    window is, or the Settings button. */
const OPEN_ON_RAIL = '.rail .rail-item[data-state]';

/** Create a desktop through the menu, returning once the desk is showing it. */
async function createDesktop(page, name) {
  await openMenu(page);
  await page.getByRole('button', { name: 'New desktop' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  if (name) await dialog.getByLabel('Name').fill(name);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await dialog.waitFor({ state: 'detached' });
}

/** Choose a desktop by name and wait for its board. */
async function choose(page, name) {
  await openMenu(page);
  await page.locator('.desktop-menu-choice', { hasText: name }).click();
  await page.locator('.desktop-menu').waitFor({ state: 'detached' });
  await waitForDesktop(page, name);
}

try {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(output);
    try {
      if ((await fetch(base + '/api/health')).ok) break;
    } catch {
      /* not up yet */
    }
    if (i === 99) throw new Error(`Fixture server did not start: ${output}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  browser = await chromium.launch({
    headless: true,
    channel: process.env.VELA_BROWSER_CHANNEL || 'chrome',
  });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  // Init scripts run in every frame, including the sandboxed app window, where
  // localStorage is deliberately unreachable. Only the hub page needs the flag.
  await context.addInitScript(() => {
    try {
      localStorage.setItem('vela.welcome.v1', 'done');
    } catch {
      /* Not the hub page. */
    }
  });
  const page = await context.newPage();
  // Hold a resize delivery until the last window has closed. A detached
  // desktop must not measure the missing host or update another workspace.
  await page.addInitScript(() => {
    window.ResizeObserver = class extends ResizeObserver {
      constructor(callback) {
        super(callback);
        this.deliver = (target) => callback([{ target }], this);
      }

      observe(target, options) {
        if (target.matches('.view-host')) window.deliverHostResize = () => this.deliver(target);
        super.observe(target, options);
      }
    };
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(base + '/');
  await page.locator('.desk-grid').waitFor();

  // --- the desk you already had -------------------------------------------
  await page.locator(DESKTOP_MENU).waitFor();
  assert.equal(await page.locator('.desktop-switcher-name').count(), 0, 'one desktop is unnamed');
  const firstBoard = await labels(page);
  assert.ok(firstBoard.includes('Today'), `the first desk is here: ${firstBoard}`);

  // --- a second desktop is a separate workspace ---------------------------
  await createDesktop(page, 'Taxes');
  await waitForDesktop(page, 'Taxes');
  assert.equal(await page.locator('.desktop-switcher-name').innerText(), 'Taxes');
  const nothing = page.locator('.desk-empty', { hasText: 'This desk is empty.' });
  await nothing.waitFor();
  assert.deepEqual(
    await labels(page),
    [],
    'a new desktop starts empty rather than copying the first one',
  );

  // Put something on it, and check the first one is untouched.
  await nothing.getByRole('button', { name: 'Add widget', exact: true }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('button', { name: /^Clock/ }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  // Let Taxes save on the server but switch back to the original desktop
  // before that response is delivered. A save belongs to its own board.
  const boardSaved = Promise.withResolvers();
  const sendBoard = Promise.withResolvers();
  const savingBoard = page.waitForRequest(
    (r) => r.url().endsWith('/boards') && r.method() === 'PUT',
  );
  await page.route(
    '**/boards',
    async (route) => {
      const response = await route.fetch();
      boardSaved.resolve(response.status());
      await sendBoard.promise;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Done' }).click();
  await page.locator('.desk-frame[aria-label="Clock"]').waitFor();

  const boardRequest = await savingBoard;
  assert.equal(await boardSaved.promise, 200);
  const otherBoard = page.waitForResponse(
    (r) => r.url().endsWith('/boards') && r.request().method() === 'GET',
  );
  await choose(page, 'Desktop 1');
  await (await otherBoard).finished();
  await waitForLabels(page, firstBoard);

  sendBoard.resolve();
  await (await boardRequest.response()).finished();

  await waitForLabels(page, firstBoard).catch(async () => {
    assert.deepEqual(
      await labels(page),
      firstBoard,
      'arranging one desktop leaves the other exactly as it was',
    );
  });

  // --- each desktop is dressed its own way --------------------------------
  await choose(page, 'Taxes');
  await page.locator('.desk-frame[aria-label="Clock"]').waitFor();
  await openDeskMenu(page);
  await page.getByRole('menuitem', { name: 'Personalise' }).click();
  // Settings › Appearance, in a window on this desktop.
  const sheet = page.locator('#settings-appearance');
  await sheet.waitFor();
  assert.match(await sheet.innerText(), /Taxes/, 'Appearance says which desktop it is changing');
  await sheet.getByRole('button', { name: /^Canaima/ }).click();
  await page.waitForFunction(() => document.body.dataset.deskWallpaper === 'canaima');
  const settingsWindow = page.locator('.window-frame', { has: page.locator('.settings-window') });
  await settingsWindow.getByRole('button', { name: 'Close Settings', exact: true }).click();
  await settingsWindow.waitFor({ state: 'detached' });
  await page.locator('.view-host').waitFor({ state: 'detached' });
  await page.evaluate(() => window.deliverHostResize());

  await choose(page, 'Desktop 1');
  await page.waitForFunction(() => document.body.dataset.deskWallpaper === 'choroni');

  // Alt+Shift+arrows step between desktops, wrapping, and each one comes back
  // dressed as it was.
  await page.locator('body').focus();
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await waitForDesktop(page, 'Taxes');
  await page.waitForFunction(() => document.body.dataset.deskWallpaper === 'canaima');
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await waitForDesktop(page, 'Desktop 1');
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  await waitForDesktop(page, 'Taxes');
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  await waitForDesktop(page, 'Desktop 1');
  await page.waitForFunction(() => document.body.dataset.deskWallpaper === 'choroni');

  // --- it all survives a reload -------------------------------------------
  await page.reload();
  await page.locator('.desk-grid').waitFor();
  await page.waitForFunction(() => document.body.dataset.deskWallpaper === 'choroni');
  await choose(page, 'Taxes');
  await page.locator('.desk-frame[aria-label="Clock"]').waitFor();
  await page.waitForFunction(() => document.body.dataset.deskWallpaper === 'canaima');

  // On a page the rail and the top bar wear the picture of the desktop someone
  // came from.
  await page.goto(`${base}/library`);
  const around = (picture) =>
    page.waitForFunction(
      (wanted) =>
        document.body.dataset.deskWallpaper === wanted && !('desk' in document.body.dataset),
      picture,
    );
  await around('canaima');
  await choose(page, 'Desktop 1');
  await page.goto(`${base}/library`);
  await around('choroni');
  await choose(page, 'Taxes');
  await page.locator('.desk-frame[aria-label="Clock"]').waitFor();

  // --- the choice belongs to this browser, not to the server --------------
  const other = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await other.addInitScript(() => {
    try {
      localStorage.setItem('vela.welcome.v1', 'done');
    } catch {
      /* See above. */
    }
  });
  const second = await other.newPage();
  await second.goto(base + '/');
  await second.locator('.desk-grid').waitFor();
  await second.locator(DESKTOP_MENU).waitFor();
  assert.equal(await desktopName(second), 'Desktop 1', 'another device keeps its own selection');
  assert.equal(await desktopName(page), 'Taxes', 'and choosing there did not move this one');

  // A link straight to one workspace selects it for that browser.
  const taxesId = await second.evaluate(async () => {
    const { token } = await (
      await fetch('/api/session', { headers: { 'X-Vela-Bootstrap': '1' } })
    ).json();
    const list = await (
      await fetch('/api/desktops', { headers: { Authorization: `Bearer ${token}` } })
    ).json();
    return list.desktops.find((desktop) => desktop.name === 'Taxes').id;
  });
  await second.goto(`${base}/desktops/${taxesId}`);
  await second.locator('.desk-frame[aria-label="Clock"]').waitFor();
  assert.equal(await desktopName(second), 'Taxes');

  // An id that names nothing gets a way out rather than an empty board.
  await second.goto(`${base}/desktops/${'0'.repeat(32)}`);
  await second.getByText('That desktop is not here').waitFor();
  await second.getByRole('link', { name: 'Go to your desk' }).click();
  await second.locator('.desk-grid').waitFor();
  await other.close();

  // --- the menu works from the keyboard -----------------------------------
  await page.goto(base + '/');
  await page.locator('.desk-grid').waitFor();
  const trigger = page.locator(DESKTOP_MENU);
  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.locator('.desktop-menu').waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement.dataset.selected),
    'true',
    'the keyboard lands on the desktop already selected',
  );
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.locator('.desktop-menu').waitFor({ state: 'detached' });
  assert.equal(
    await trigger.evaluate((button) => button === document.activeElement),
    true,
    'closing the menu puts focus back on what opened it',
  );

  // Escape closes it without choosing.
  const before = await desktopName(page);
  await openMenu(page);
  await page.keyboard.press('Escape');
  await page.locator('.desktop-menu').waitFor({ state: 'detached' });
  assert.equal(await desktopName(page), before);

  // --- renaming, and losing a race ----------------------------------------
  await openMenu(page);
  await page
    .getByRole('button', { name: /^Rename / })
    .last()
    .click();
  const renameDialog = page.getByRole('dialog');
  await renameDialog.waitFor();
  // Something else renames it first, so this save is working from a revision
  // the server has already moved past.
  await page.evaluate(async () => {
    const { token } = await (
      await fetch('/api/session', { headers: { 'X-Vela-Bootstrap': '1' } })
    ).json();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const list = await (await fetch('/api/desktops', { headers })).json();
    const target = list.desktops[list.desktops.length - 1];
    await fetch(`/api/desktops/${target.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: 'Renamed elsewhere', revision: target.revision }),
    });
  });
  await renameDialog.getByLabel('Name').fill('Mine');
  await renameDialog.getByRole('button', { name: 'Rename' }).click();
  await renameDialog.getByRole('alert').waitFor();
  assert.match(
    await renameDialog.getByRole('alert').innerText(),
    /changed somewhere else/i,
    'a rename that lost the race says so instead of overwriting',
  );
  await page.keyboard.press('Escape');
  await renameDialog.waitFor({ state: 'detached' });

  // --- deleting a desktop leaves the apps alone ---------------------------
  const kept = await page.evaluate(async () => {
    const { token } = await (
      await fetch('/api/session', { headers: { 'X-Vela-Bootstrap': '1' } })
    ).json();
    const headers = { Authorization: `Bearer ${token}` };
    return (await (await fetch('/api/apps', { headers })).json()).apps.map((app) => app.id);
  });
  await openMenu(page);
  await page
    .getByRole('button', { name: /^Delete / })
    .last()
    .click();
  const confirm = page.getByRole('dialog');
  await confirm.waitFor();
  assert.match(await confirm.innerText(), /apps and everything they have saved stay/i);
  await confirm.getByRole('button', { name: 'Delete desktop' }).click();
  await confirm.waitFor({ state: 'detached' });
  await waitForDesktop(page, 'Desktop 1');
  assert.deepEqual(
    await page.evaluate(async () => {
      const { token } = await (
        await fetch('/api/session', { headers: { 'X-Vela-Bootstrap': '1' } })
      ).json();
      const headers = { Authorization: `Bearer ${token}` };
      return (await (await fetch('/api/apps', { headers })).json()).apps.map((app) => app.id);
    }),
    kept,
    'deleting a workspace is not uninstalling anything',
  );

  // The last desktop cannot be deleted, so the control is not offered.
  await openMenu(page);
  assert.equal(await page.locator('.desktop-menu-row').count(), 1);
  assert.equal(await page.locator('.desktop-menu-action:disabled').count(), 1);
  await page.keyboard.press('Escape');

  // --- All apps opens over the desk rather than replacing it --------------
  await page.locator('.rail').getByRole('button', { name: 'All apps' }).click();
  await page.locator('.apps-overlay .launchpad').waitFor();
  assert.equal(
    await page.locator('.desk-grid').count(),
    1,
    'the desk stays mounted underneath the grid',
  );
  assert.equal(
    await page.locator('.shell-main > .workspace').getAttribute('aria-hidden'),
    'true',
    'the page underneath is scenery while the grid is up',
  );
  await page.locator('.launchpad input[type="search"]').fill('zzzz-no-such-app');
  await page.locator('.launch-empty').getByText('zzzz-no-such-app', { exact: false }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.apps-overlay').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.shell-main > .workspace').getAttribute('aria-hidden'), null);
  await page.locator('.desk-grid').waitFor();

  // --- windows on a desktop -----------------------------------------------
  // A real installed app, opened as a window, minimized, restored, maximized
  // and closed. The point of each step is that these are four different things:
  // only the last one ends anything.
  const installed = await page.evaluate(
    async (folder) => {
      const { token } = await (
        await fetch('/api/session', { headers: { 'X-Vela-Bootstrap': '1' } })
      ).json();
      const hub = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const review = await (
        await fetch('/api/releases/prepare', {
          method: 'POST',
          headers: hub,
          body: JSON.stringify({ folder }),
        })
      ).json();
      if (!review.review) return { error: review.detail || 'prepare failed' };
      const committed = await fetch(`/api/releases/${review.review}/commit`, {
        method: 'POST',
        headers: hub,
        body: JSON.stringify({
          capabilities: review.capabilities,
          operations: review.operations,
        }),
      });
      return { ok: committed.ok };
    },
    path.join(root, 'tests/fixtures/widget-fixture'),
  );
  assert.ok(installed.ok, `installing the fixture app: ${JSON.stringify(installed)}`);

  await page.goto(base + '/');
  await page.locator('.desk-grid').waitFor();
  await page.locator('.rail').getByRole('button', { name: 'All apps' }).click();
  await page.locator('.apps-overlay .launchpad').waitFor();
  const tile = page.locator('.launch-tile', { hasText: 'Widget Fixture' }).first();
  await tile.waitFor();
  // Typing from the grid is still searching: the letter lands in the box and
  // focus goes with it.
  await tile.focus();
  await page.keyboard.press('w');
  const search = page.locator('.launchpad-hero input');
  assert.equal(await search.inputValue(), 'w', 'a letter typed on a tile goes into search');
  assert.ok(
    await search.evaluate((input) => input === document.activeElement),
    'and focus follows it',
  );
  await tile.click({ button: 'right' });
  // A letter in a menu moves to the next item that starts with it.
  const firstItem = await page.evaluate(() => document.activeElement?.textContent?.trim());
  await page.keyboard.press('o');
  const typedTo = await page.evaluate(() => document.activeElement?.textContent?.trim());
  assert.match(typedTo, /^Open/, 'type-ahead lands on an item starting with the letter');
  assert.notEqual(typedTo, firstItem, 'and moves past the one already focused');
  // `Open` is the window; `Open full screen` is the page. The window is what
  // this suite is about.
  await page.getByRole('menuitem', { name: 'Open', exact: true }).click();

  const window = page.locator('.window-frame').first();
  await window.waitFor();
  const shots = path.join(root, 'docs/screenshots/desktops');
  await fs.mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, 'window-1366.png') });
  assert.match(await window.locator('.window-title').innerText(), /Widget Fixture/);
  // The window in front wears its app's colour, deep enough to carry white: one
  // piece, the bar and the mat around the app together.
  const chrome = await window.evaluate((frame) => {
    const dark = document.documentElement.dataset.theme === 'dark';
    const probe = document.createElement('span');
    probe.style.color = getComputedStyle(frame).getPropertyValue(
      dark ? '--tone-frame-dark' : '--tone-frame',
    );
    document.body.append(probe);
    const tone = getComputedStyle(probe).color;
    probe.remove();
    return {
      tone,
      frame: getComputedStyle(frame).backgroundColor,
      bar: getComputedStyle(frame.querySelector('.window-bar')).backgroundColor,
      ink: getComputedStyle(frame.querySelector('.window-title')).color,
    };
  });
  assert.equal(chrome.frame, chrome.tone, 'the window is framed in the app’s own colour');
  assert.equal(chrome.bar, 'rgba(0, 0, 0, 0)', 'and its bar has no other ground of its own');
  assert.equal(chrome.ink, 'rgb(255, 255, 255)');
  // The rail names it, because an open window is on the rail.
  await page.locator('.rail-views .rail-item').first().waitFor();
  // So does the browser tab.
  await page.waitForFunction(() => document.title === 'Widget Fixture · Vela');

  // Clicking inside an app brings its window forward, although the click
  // itself only ever reaches the app's own document.
  await page.locator('.rail-foot').getByRole('button', { name: 'Settings' }).click();
  const settingsFrame = page.locator('.window-frame', { has: page.locator('.settings-window') });
  await settingsFrame.waitFor();
  await page.waitForFunction(() =>
    document.querySelector('.window-frame.is-selected .settings-window'),
  );
  await page.waitForFunction(() => document.title === 'Settings · Vela');
  // Settings opens over the app; move it aside by its title bar so part of the
  // app is uncovered, and its own buttons can still be reached.
  const bar = await settingsFrame.locator('.window-title').boundingBox();
  await page.mouse.move(bar.x + 20, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + 130, bar.y + bar.height / 2 + 60, { steps: 8 });
  await page.mouse.up();
  // By what it holds, not by place: the two frames are in id order.
  const appFrame = page.locator('.window-frame', { has: page.locator('iframe') });
  const appBox = await appFrame.locator('.window-body').boundingBox();
  await page.mouse.click(appBox.x + 40, appBox.y + appBox.height / 2);
  await page.waitForFunction(
    () => !document.querySelector('.window-frame.is-selected .settings-window'),
    null,
    { timeout: 5000 },
  );
  assert.ok(
    await appFrame.evaluate((node) => node.classList.contains('is-selected')),
    'the app window is the selected one after a click inside it',
  );
  await page.waitForFunction(() => document.title === 'Widget Fixture · Vela');
  await settingsFrame.getByRole('button', { name: /^Close / }).click();
  await settingsFrame.waitFor({ state: 'detached' });

  // --- the keyboard ---------------------------------------------------------
  // Window shortcuts act on the selected window while focus is on Vela itself,
  // so the title bar is clicked first to take focus out of the app.
  await window.locator('.window-title').click();
  await page.keyboard.press('Alt+ArrowUp');
  await page.locator('.window-frame.is-placed').waitFor();
  await page.keyboard.press('Alt+ArrowDown');
  await page.waitForFunction(() => !document.querySelector('.window-frame.is-placed'));
  assert.equal(await page.locator('.window-frame').count(), 1, 'Alt+↓ restored, not minimized');

  // The window menu lists the same controls with their keys beside them.
  await window.locator('.window-title').click({ button: 'right' });
  const maximizeItem = page.getByRole('menuitem', { name: /^Maximize/ });
  await maximizeItem.waitFor();
  assert.match(await maximizeItem.innerText(), /Alt\+↑/);
  await page.keyboard.press('Escape');

  // A second window, then the switcher: one tap of Alt+` goes back to the
  // window you were in before, and letting go of Alt is the choice.
  await page.locator('.rail-foot').getByRole('button', { name: 'Settings' }).click();
  await page.waitForFunction(() =>
    document.querySelector('.window-frame.is-selected .settings-window'),
  );
  await page.locator('.window-frame.is-selected .window-title').click();
  await page.keyboard.down('Alt');
  await page.keyboard.press('Backquote');
  const switcher = page.locator('.window-switcher');
  await switcher.waitFor();
  assert.equal(await switcher.getByRole('option').count(), 2);
  assert.match(
    await switcher.locator('[aria-selected="true"]').innerText(),
    /Widget Fixture/,
    'the switcher starts on the window behind the front one',
  );
  await page.keyboard.up('Alt');
  await switcher.waitFor({ state: 'detached' });
  await page.waitForFunction(
    () => !document.querySelector('.window-frame.is-selected .settings-window'),
  );
  await page.waitForFunction(() => document.title === 'Widget Fixture · Vela');

  // Show the desktop puts both away, and the same key brings both back.
  await page.locator('.window-frame.is-selected .window-title').click();
  await page.keyboard.press('Alt+Shift+KeyD');
  await windowsShown(page, 0);
  assert.equal(
    await page.locator(`${OPEN_ON_RAIL}[data-state="minimized"]`).count(),
    2,
    'both windows are minimized, not closed',
  );
  await page.keyboard.press('Alt+Shift+KeyD');
  await windowsShown(page, 2);

  // Close by key: the switcher picks Settings, Alt+Shift+W closes it.
  await page
    .locator('.window-frame', { has: page.locator('iframe') })
    .locator('.window-title')
    .click();
  // Hold the server's selection response until closing Settings has loaded
  // the remaining window. A late reply must not bring back the old focus.
  const selection = page.waitForRequest('**/selected-view');
  const ready = Promise.withResolvers();
  const resume = Promise.withResolvers();
  await page.route(
    '**/selected-view',
    async (route) => {
      const response = await route.fetch();
      ready.resolve(response.status());
      await resume.promise;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await page.keyboard.press('Alt+Backquote');
  await page.waitForFunction(() =>
    document.querySelector('.window-frame.is-selected .settings-window'),
  );
  const request = await selection;
  assert.equal(await ready.promise, 200);
  await page.keyboard.press('Alt+Shift+KeyW');
  await page.waitForFunction(() => document.querySelectorAll('.window-frame').length === 1);
  resume.resolve();
  await (await request.response()).finished();

  // The sheet lists what was just used, in its own group.
  await page.keyboard.press('Shift+Slash');
  const shortcutSheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await shortcutSheet.waitFor();
  assert.ok(await shortcutSheet.getByRole('region', { name: 'Windows' }).isVisible());
  assert.match(await shortcutSheet.innerText(), /Switch windows/);
  await page.keyboard.press('Escape');
  await shortcutSheet.waitFor({ state: 'hidden' });

  // --- layouts ------------------------------------------------------------
  const host = await page.locator('.view-host').boundingBox();
  const appWindow = page.locator('.window-frame').first();
  const near = (a, b, slack = 12) => Math.abs(a - b) <= slack;

  // The rail says what an open window is doing, not just its name.
  assert.equal(await page.locator('.rail-views .rail-tip-state').first().textContent(), 'In front');

  // Alt+Z opens the picker with focus on a cell; Escape puts it away.
  await appWindow.locator('.window-title').click();
  await page.keyboard.press('Alt+KeyZ');
  const picker = page.getByRole('dialog', { name: /^Snap layouts for / });
  await picker.waitFor();
  assert.ok(
    await picker.evaluate((node) => node.contains(document.activeElement)),
    'the picker opened from a key takes focus',
  );
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'detached' });

  // From the window menu: a quarter is a floating window in that corner.
  await appWindow.locator('.window-title').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Snap layouts/ }).click();
  await picker.getByRole('button', { name: 'Top left quarter' }).first().click();
  await picker.waitFor({ state: 'detached' });
  await page.waitForFunction((half) => {
    const box = document.querySelector('.window-frame')?.getBoundingClientRect();
    return box && Math.abs(box.width - half) < 12;
  }, host.width / 2);
  let box = await appWindow.boundingBox();
  assert.ok(near(box.x, host.x) && near(box.y, host.y), 'the quarter is in the top-left corner');
  assert.ok(near(box.height, host.height / 2), 'and half as tall as the desk');

  // Resting on maximize offers the same picker, without taking focus.
  await appWindow.getByRole('button', { name: /^Maximize / }).hover();
  await picker.waitFor();
  await picker.getByRole('button', { name: 'Right two thirds' }).click();
  await page.waitForFunction(
    (x) => {
      const box = document.querySelector('.window-frame')?.getBoundingClientRect();
      return box && Math.abs(box.x - x) < 12;
    },
    host.x + host.width / 3,
  );

  // Dragging the title bar to the top of the desk maximizes. Straight up, because
  // the window comes back to where the drag left it.
  box = await appWindow.locator('.window-title').boundingBox();
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, host.y + 20, { steps: 6 });
  await page.mouse.move(box.x + 30, host.y - 6, { steps: 4 });
  await page.locator('.snap-preview').waitFor();
  await page.mouse.up();
  await page.locator('.window-frame.is-placed').waitFor();
  await page.keyboard.press('Alt+ArrowDown');
  await page.waitForFunction(() => !document.querySelector('.window-frame.is-placed'));

  // --- show desktop from the desk menu ------------------------------------
  await openDeskMenu(page);
  await page.getByRole('menuitem', { name: /^Show desktop/ }).click();
  await windowsShown(page, 0);
  await openDeskMenu(page);
  await page.getByRole('menuitem', { name: /^Bring windows back/ }).click();
  await windowsShown(page, 1);

  // --- every desktop at once ----------------------------------------------
  await appWindow.locator('.window-title').click();
  await page.keyboard.press('Alt+Shift+ArrowUp');
  const overview = page.getByRole('dialog', { name: 'Desktops' });
  await overview.waitFor();
  const cards = overview.locator('.desktop-card');
  assert.ok((await cards.count()) >= 1);
  await page.waitForFunction(() =>
    /window/.test(
      document.querySelector('.desktop-card.is-current .desktop-card-meta')?.textContent,
    ),
  );
  assert.match(await overview.locator('.desktop-card.is-current').innerText(), /1 window/);
  await page.keyboard.press('Escape');
  await overview.waitFor({ state: 'hidden' });

  // --- quick settings -----------------------------------------------------
  const baseTheme = await page.evaluate(() => document.documentElement.dataset.theme || 'light');
  const flipped = baseTheme === 'dark' ? 'Light' : 'Dark';
  await page.getByRole('button', { name: 'Quick settings' }).click();
  const quick = page.getByRole('dialog', { name: 'Quick settings' });
  await quick.waitFor();
  await quick.getByRole('button', { name: flipped, exact: true }).click();
  await page.waitForFunction(
    (want) => document.documentElement.dataset.theme === want,
    flipped.toLowerCase(),
  );
  await quick
    .getByRole('button', { name: baseTheme === 'dark' ? 'Dark' : 'Light', exact: true })
    .click();
  await page.waitForFunction(
    (want) => (document.documentElement.dataset.theme || 'light') === want,
    baseTheme,
  );
  assert.ok(
    await quick.getByRole('button', { name: /Show desktop/ }).isEnabled(),
    'show desktop is offered while a window is open',
  );
  await page.keyboard.press('Escape');
  await quick.waitFor({ state: 'detached' });

  // Minimize: the window goes, the rail entry stays, and nothing ended. What
  // somebody was in the middle of is written into the app here, and read back
  // once the window has been away.
  const inApp = (body) =>
    page
      .frames()
      .find((frame) => frame.url().includes('widget-fixture'))
      .evaluate(body);
  await inApp(() => {
    globalThis.halfWritten = 'half a sentence';
  });
  await window.getByRole('button', { name: /^Minimize / }).click();
  await windowsShown(page, 0);
  assert.equal(
    await page.locator('.rail-views .rail-item[data-state="minimized"]').count(),
    1,
    'a minimized window is still open, which is the point of minimizing',
  );
  const stillOpen = await page.evaluate(
    async (desktopId) => {
      const { token } = await (
        await fetch('/api/session', { headers: { 'X-Vela-Bootstrap': '1' } })
      ).json();
      const payload = await (
        await fetch(`/api/desktops/${desktopId}/views`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).json();
      return payload.views.map((entry) => ({
        minimized: entry.window.minimized,
        kind: entry.kind,
      }));
    },
    await page.evaluate(() => localStorage.getItem('vela:selected-desktop')),
  );
  assert.deepEqual(stillOpen, [{ minimized: true, kind: 'app' }]);

  // Restoring from the rail brings the same window back — and it is measured
  // once it has arrived, not while it is still flying there.
  await page.locator('.rail-views .rail-item').first().click();
  await windowsShown(page, 1);
  await page.locator('.window-frame:not(.is-travelling)').waitFor();
  assert.equal(
    await inApp(() => globalThis.halfWritten),
    'half a sentence',
    'the app ran on while its window was away',
  );

  // Pressing the icon of the window in front puts it away, and pressing it
  // again brings it back.
  await page.locator('.rail-views .rail-item[data-state="front"]').click();
  await windowsShown(page, 0);
  await page.locator('.rail-views .rail-item[data-state="minimized"]').click();
  await windowsShown(page, 1);
  await page.locator('.window-frame:not(.is-travelling)').waitFor();

  // What the server has of the windows on this desktop.
  const selectedDesktop = await page.evaluate(() => localStorage.getItem('vela:selected-desktop'));
  const stored = () =>
    page.evaluate(async (desktopId) => {
      const { token } = await (
        await fetch('/api/session', { headers: { 'X-Vela-Bootstrap': '1' } })
      ).json();
      const { views, layout } = await (
        await fetch(`/api/desktops/${desktopId}/views`, {
          headers: { Authorization: `Bearer ${token}`, 'X-Test': 'not held' },
        })
      ).json();
      return {
        minimized: views.map((entry) => entry.window.minimized),
        bounds: views.map((entry) => entry.window.bounds),
        arrangement: layout.arrangement,
        revision: layout.revision,
      };
    }, selectedDesktop);
  await until(async () => !(await stored()).minimized[0]);

  // Maximize fills the work area and leaves the rail reachable.
  const { revision } = await stored();
  const floating = await page.locator('.window-frame').boundingBox();
  await window.getByRole('button', { name: /^Maximize / }).click();
  await page.locator('.window-frame[class*="is-placed"]').waitFor();
  const filled = await page.locator('.window-frame').boundingBox();
  assert.ok(filled.width > floating.width, 'maximizing makes it bigger');
  assert.ok(await page.locator('.rail').isVisible(), 'and the rail is still there');
  await window.getByRole('button', { name: /^Restore / }).click();
  await page.waitForFunction((width) => {
    const node = document.querySelector('.window-frame');
    return node && Math.round(node.getBoundingClientRect().width) === Math.round(width);
  }, floating.width);

  // A computer busy with something else answers late. Here it does not answer at
  // all until everything has been pressed: each press still happens at once, and
  // when the answers come none of them undoes a press that came after it.
  let answers = null;
  await page.route(/\/api\/desktops\/[^/]+\/(views|layout)/, async (route) => {
    if (route.request().headers()['x-test'] !== 'not held') await answers?.promise;
    await route.continue();
  });
  const hold = () => (answers = Promise.withResolvers());
  await until(async () => (await stored()).revision === revision + 2);
  const untouched = await stored();
  hold();
  await window.getByRole('button', { name: /^Minimize / }).click();
  await windowsShown(page, 0);
  await page.locator('.rail-views .rail-item[data-state="minimized"]').click();
  await windowsShown(page, 1);
  await page.locator('.window-frame:not(.is-travelling)').waitFor();
  await window.getByRole('button', { name: /^Maximize / }).click();
  await page.locator('.window-frame[class*="is-placed"]').waitFor();
  await window.getByRole('button', { name: /^Restore / }).click();
  await page.locator('.window-frame:not([class*="is-placed"])').waitFor();
  assert.deepEqual(await stored(), untouched, 'the server has not been told any of it yet');
  answers.resolve();
  await until(async () => {
    const now = await stored();
    return now.revision === untouched.revision + 2 && !now.minimized[0];
  });
  const told = await stored();
  assert.equal(told.arrangement, 'floating');
  await windowsShown(page, 1);
  assert.equal(await page.locator('.window-frame[class*="is-placed"]').count(), 0);

  // A page left right after somebody lets go of a window has already said where.
  const grip = () => window.locator('.window-title').boundingBox();
  const drag = async (right, down) => {
    const { x, y } = await grip();
    await page.mouse.move(x + 4, y + 8);
    await page.mouse.down();
    await page.mouse.move(x + 4 + right, y + 8 + down, { steps: 4 });
    await page.mouse.up();
  };
  await drag(-40, 30);
  await page.reload();
  await until(async () => (await stored()).bounds[0].x === told.bounds[0].x - 40);
  await windowsShown(page, 1);

  // An app that brings something of its own into view moves nothing around its
  // window, although most of that window hangs over the edge of the desk.
  await page.locator('.window-frame-app.is-revealed').waitFor();
  const { x, y } = await grip();
  await drag(1100 - x, 700 - y);
  const places = () =>
    page.evaluate(() =>
      ['.rail', '.topbar', '.window-frame'].flatMap((name) => {
        const { x, y } = document.querySelector(name).getBoundingClientRect();
        return [Math.round(x), Math.round(y)];
      }),
    );
  const standing = await places();
  await inApp(() => {
    const corner = document.createElement('i');
    corner.style.cssText = 'position: fixed; right: 0; bottom: 0; width: 8px; height: 8px';
    document.body.append(corner);
    corner.scrollIntoView();
  });
  await page.waitForTimeout(400);
  const after = await places();
  assert.ok(
    after.every((at, i) => near(at, standing[i])),
    `the rail, the bar and the window stay where they are: ${standing} became ${after}`,
  );
  await drag(x - 1100, y - 700);

  // Closing is the only one of the four that ends anything.
  hold();
  await window.getByRole('button', { name: /^Close / }).click();
  await page.locator('.window-frame').waitFor({ state: 'detached' });
  assert.equal(await page.locator(OPEN_ON_RAIL).count(), 0);
  assert.equal(
    (await stored()).minimized.length,
    1,
    'gone from the screen before the server knows',
  );
  answers.resolve();
  await until(async () => (await stored()).minimized.length === 0);
  assert.equal(await page.locator('.window-frame').count(), 0, 'and it does not come back');
  const apps = await page.evaluate(async () => {
    const { token } = await (
      await fetch('/api/session', { headers: { 'X-Vela-Bootstrap': '1' } })
    ).json();
    const payload = await (
      await fetch('/api/apps', { headers: { Authorization: `Bearer ${token}` } })
    ).json();
    return payload.apps.filter((app) => app.installed).map((app) => app.id);
  });
  assert.ok(apps.includes('widget-fixture'), 'closing a window does not uninstall anything');

  // Something pressed before Vela knows which desktop this is opens as soon as it
  // does, and somebody who pressed again meanwhile still gets one window.
  const known = Promise.withResolvers();
  await page.route(
    '**/api/desktops',
    async (route) => {
      await known.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await page.reload();
  await page.locator('.rail').getByRole('button', { name: 'Settings', exact: true }).dblclick();
  assert.equal(await page.locator('.window-frame').count(), 0);
  known.resolve();
  await settingsWindow.waitFor();
  await until(async () => (await stored()).minimized.length === 1);
  await windowsShown(page, 1);

  assert.deepEqual(errors, []);
  console.log(
    'PASS: the first desk as Desktop 1, a second workspace with its own board and wallpaper, ' +
      'per-device selection, a direct link and an unknown one, keyboard menu and focus return, ' +
      'a rename that lost its race, deletion leaving apps installed, All apps over the desk, ' +
      'type-to-search and menu type-ahead, the tab title, a click inside an app bringing its ' +
      'window forward, window keys, the switcher, show desktop and the shortcut sheet, ' +
      'snap layouts from a key, the menu and a hover, a drag to the top, the desktop ' +
      'overview, quick settings, ' +
      'and a window in its app’s colour, minimized with its app running on, restored from the ' +
      'rail, maximized and closed, at once although the server answers late, moved right ' +
      'before the page is left, hanging over the edge without moving the desk, and one window ' +
      'for two presses that came too early',
  );
  await context.close();
} finally {
  await browser?.close();
  server.kill();
}
