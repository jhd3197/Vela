import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { checkFrame, frameOf } from './assert-frame.mjs';

// The top bar against a real engine, with three disposable apps: a fixed-size
// calculator, a weather app granted the top bar, and ordinary notes. It runs on
// a disposable data directory, so it never touches the user's own desk or
// installed apps.
//
// This is the half that cannot be checked without a browser. The focus rules,
// the geometry and the payload caps are arithmetic and are covered by
// `tests/top-bar.test.mjs`, `tests/app-windows.test.mjs` and
// `tests/bridge.test.mjs`. What is here is what only a real page can answer:
// that the bar is one bar at every width and beside every window, that clicking
// a window changes whose menus it carries, that a window whose app said
// "no maximize" does not have the button, that an app's published item appears
// in the bar and goes away with its window, and that an app's own tabs stand in
// its window's bar and drive the app from there.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const python =
  process.env.VELA_TEST_PYTHON ||
  path.join(root, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const port = 17718;
const server = spawn(python, ['scripts/serve-topbar-fixtures.py', '--port', String(port)], {
  cwd: root,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
const base = `http://127.0.0.1:${port}`;
let output = '',
  browser;
server.stdout.on('data', (data) => {
  output += data;
});
server.stderr.on('data', (data) => {
  output += data;
});
server.on('error', (error) => {
  output += error.message;
});

const shots = path.join(root, 'docs/screenshots/top-bar');

/** Wait until the bar carries these menus, whoever they belong to. */
const menusAre = (page, expected) =>
  page.waitForFunction(
    (want) =>
      JSON.stringify(
        [...document.querySelectorAll('.topbar-menu')].map((node) => node.textContent.trim()),
      ) === want,
    JSON.stringify(expected),
    { timeout: 5000 },
  );

/** Wait until this app's window is the one in front. */
const inFront = (page, name) =>
  page.waitForFunction(
    (want) =>
      document.querySelector('.window-frame.is-selected .window-title')?.textContent === want,
    name,
    { timeout: 5000 },
  );

/** Bring a window forward from its icon on the rail, wherever it is covered. */
const fromRail = (page, name) =>
  page
    .locator('.rail .rail-item', { has: page.locator(`.rail-tip-name:text-is("${name}")`) })
    .click();

/** The labels of the menus the bar is offering right now. */
const menuLabels = (page) =>
  page.locator('.topbar-menu').evaluateAll((nodes) => nodes.map((node) => node.textContent.trim()));

/** The status items at the right of the bar, as their accessible names. */
const statusItems = (page) =>
  page
    .locator('.topbar-status')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));

/** Open one of the fixture apps in a window on the desk. */
async function openApp(page, name) {
  await page.locator('.rail').getByRole('button', { name: 'All apps' }).click();
  await page.locator('.apps-overlay .launchpad').waitFor();
  await page.locator('.launch-tile', { hasText: name }).first().click();
  await page.locator(`.window-frame:has(.window-title:text-is("${name}"))`).waitFor();
  await page.waitForURL(`${base}/`);
}

const frameFor = (page, name) =>
  page.locator(`.window-frame:has(.window-title:text-is("${name}"))`);

/**
 * Run something inside a fixture app's own document.
 *
 * Looked up at the moment of the call rather than held: a window that has been
 * clicked, raised or re-rendered has a new frame, and a reference taken earlier
 * is detached by the time it is used. The page itself is not one of them, though
 * the address of an app's own page names the app too.
 */
async function inApp(page, appId, body) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const frame = page
      .frames()
      .find((entry) => entry !== page.mainFrame() && entry.url().includes(appId));
    if (frame) {
      try {
        return await frame.evaluate(body);
      } catch (error) {
        if (!/detached|destroyed|Execution context/i.test(error.message)) throw error;
      }
    }
    await page.waitForTimeout(100);
  }
  throw new Error(`${appId} never offered a usable frame`);
}

try {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (server.exitCode !== null) throw new Error(output);
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (attempt === 149) throw new Error(`Fixture server did not start: ${output}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await fs.mkdir(shots, { recursive: true });

  browser = await chromium.launch({
    headless: true,
    ...(process.env.VELA_BROWSER_CHANNEL ? { channel: process.env.VELA_BROWSER_CHANNEL } : {}),
  });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.addInitScript(() => {
    try {
      localStorage.setItem('vela.welcome.v1', 'done');
    } catch {
      /* A sandboxed app frame has no same-origin storage, and needs none. */
    }
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(`${base}/`);
  await page.locator('.topbar').waitFor();

  // --- T01, T03: one bar, on every page, and it repeats nothing ------------
  // A page writes its own heading, so the bar does not say its name as well. It
  // names something only when it carries that thing's menus.
  assert.deepEqual(await menuLabels(page), [], 'the desk has no app menus');
  for (const route of ['/', '/library', '/ask', '/files', '/automations']) {
    await page.goto(base + route);
    await page.locator('.topbar').waitFor();
    await page.locator('main').first().waitFor();
    assert.equal(await page.locator('.topbar').count(), 1, `one bar on ${route}`);
    assert.equal(await page.locator('.topbar-name').count(), 0, `${route} is named by its page`);
    // The bar and the rail are drawn over the desktop's picture, whether or not
    // the desk is what they are around.
    await page.waitForFunction(() => document.body.dataset.deskWallpaper === 'choroni');
    assert.match(
      (await frameOf(page)).picture,
      /wallpapers\/thumbs\/choroni\.jpg/,
      `the frame on ${route}`,
    );
    // It fades in, so how much of it shows is worth asking once it has.
    await page.waitForTimeout(400);
    const { shows } = await frameOf(page);
    assert.ok(shows > 0.3 && shows < 0.9, `the frame on ${route} shows ${shows} of the picture`);
    // It reaches past the frame's edges, and that is not room to slide in.
    const slid = await page.locator('.shell').evaluate((shell) => {
      shell.scrollTo(99, 99);
      return [shell.scrollLeft, shell.scrollTop];
    });
    assert.deepEqual(slid, [0, 0], `the frame on ${route} stays where it is`);
  }
  // Someone who has asked their computer for more contrast gets solid ground.
  await page.emulateMedia({ contrast: 'more' });
  assert.equal((await frameOf(page)).picture, 'none');
  await page.emulateMedia({ contrast: null });

  // An address Vela does not have is the desk's, with its frame around it.
  await page.goto(`${base}/no-such-page`);
  await page.waitForURL(`${base}/`);
  await page.locator('.desk-grid').waitFor();
  assert.equal(await page.locator('.topbar').count(), 1);

  // --- T04: the bar owns search and the bell, and the header does not -------
  await page.goto(`${base}/library`);
  await page.locator('.workspace-header').waitFor();
  assert.equal(
    await page
      .locator('.workspace-header .searchbox, .workspace-header .searchbox-compact')
      .count(),
    0,
    'the page header does not draw a second search field under the bar',
  );
  assert.equal(
    await page.locator('.workspace-header .notif-wrap, .workspace-header .notif-btn').count(),
    0,
    'nor a second notification bell',
  );
  // Search is a field in the middle of the bar, not an icon to find first.
  const field = page.locator('.topbar').getByRole('searchbox', { name: 'Search' });
  const fieldBox = await field.locator('xpath=..').boundingBox();
  const middle = fieldBox.x + fieldBox.width / 2;
  assert.ok(Math.abs(middle - 1366 / 2) <= 32, `search is in the middle: ${middle}`);
  // It takes little room until it is used, and opens out while it is, because
  // what it finds is as wide as it is.
  assert.ok(fieldBox.width <= 220, `search at rest is ${fieldBox.width}px wide`);
  const searchIs = (check, least) =>
    page.waitForFunction(
      ([side, width]) => {
        const box = document.querySelector('.topbar > .searchbox').getBoundingClientRect();
        return side === 'open' ? box.width >= width : box.width <= width;
      },
      [check, least],
      { timeout: 5000 },
    );
  await field.fill('weather');
  await page.locator('.search-pop .search-hit').first().waitFor();
  await searchIs('open', 380);
  // Results stay as they are when the field loses the keyboard, or they would
  // move from under the one being pressed.
  await field.evaluate((node) => node.blur());
  await page.waitForTimeout(300);
  await searchIs('open', 380);
  await page.keyboard.press('Escape');
  await searchIs('closed', 220);
  const bell = page
    .locator('.topbar')
    .getByRole('button', { name: /notification/i })
    .first();
  await bell.click();
  await page.locator('.notif-pop, .notif-panel').first().waitFor();
  await page.keyboard.press('Escape');

  // --- T05: the frame takes its place from the layer scale ------------------
  const layers = await page.evaluate(() => {
    const read = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return {
      declared: {
        workspace: read('--layer-workspace'),
        rail: read('--layer-rail'),
        topbar: read('--layer-topbar'),
        pop: read('--layer-pop'),
        menu: read('--layer-menu'),
      },
      bar: getComputedStyle(document.querySelector('.topbar')).zIndex,
      rail: getComputedStyle(document.querySelector('.rail')).zIndex,
    };
  });
  for (const [name, value] of Object.entries(layers.declared)) {
    assert.match(value, /^\d+$/, `--layer-${name} is defined in one place`);
  }
  assert.equal(layers.bar, layers.declared.topbar, 'the bar takes its layer from the scale');
  assert.equal(layers.rail, layers.declared.rail, 'and so does the rail');
  assert.ok(
    Number(layers.declared.menu) > Number(layers.declared.topbar),
    'a menu opens over the bar it drops out of',
  );

  // --- The frame can be read over any picture somebody chooses --------------
  await checkFrame(page);
  await page.emulateMedia({ reducedMotion: null });

  // --- T02, T16: the bar follows the focused window -------------------------
  await page.goto(`${base}/`);
  await page.locator('.desk-grid').waitFor();
  await openApp(page, 'Notes');
  await inFront(page, 'Notes');
  assert.deepEqual(await menuLabels(page), [], 'Notes was not granted the top bar');
  assert.equal(await page.locator('.topbar-name').count(), 0, 'and its window already names it');

  await openApp(page, 'Weather');
  await inFront(page, 'Weather');
  // Menus say whose they are.
  await menusAre(page, ['File', 'View']);
  assert.equal(await page.locator('.topbar-name').innerText(), 'Weather');
  await page.screenshot({ path: path.join(shots, 'weather-focused.png') });

  // Click the other window: the menus go with the window they belong to, and
  // coming forward does not move a window that nobody has moved.
  const whereNotesIs = await frameFor(page, 'Notes').boundingBox();
  await frameFor(page, 'Notes').locator('.window-bar').click();
  await inFront(page, 'Notes');
  await menusAre(page, []);
  assert.equal(await page.locator('.topbar-name').count(), 0);
  assert.deepEqual(await frameFor(page, 'Notes').boundingBox(), whereNotesIs);
  await fromRail(page, 'Weather');
  await inFront(page, 'Weather');
  await menusAre(page, ['File', 'View']);

  // --- T17: only the vetted actions are live --------------------------------
  await page.locator('.topbar-menu', { hasText: 'File' }).click();
  const menu = page.locator('.context-menu');
  await menu.waitFor();
  const items = await menu
    .locator('button')
    .evaluateAll((nodes) =>
      nodes.map((node) => ({ label: node.textContent.trim(), disabled: node.disabled })),
    );
  assert.deepEqual(
    items,
    [
      { label: 'New reading', disabled: true },
      { label: 'Back to desk', disabled: false },
      { label: 'Close window', disabled: false },
    ],
    'an item whose action this host does not perform is drawn, and inert',
  );
  await page.screenshot({ path: path.join(shots, 'menu-open.png') });
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });

  // --- T13: the published item is in the bar, from the vetted set -----------
  await page.waitForFunction(
    () => document.querySelectorAll('.topbar-status').length === 1,
    undefined,
    {
      timeout: 15000,
    },
  );
  assert.deepEqual(
    await statusItems(page),
    ['Weather: Oslo, feels like -9'],
    'an item in somebody’s menu bar says which app put it there',
  );
  const drawn = await page
    .locator('.topbar-status')
    .first()
    .evaluate((node) => ({
      text: node.textContent.trim(),
      svgs: node.querySelectorAll('svg').length,
      images: node.querySelectorAll('img').length,
      anchors: node.querySelectorAll('a').length,
      tone: node.className,
    }));
  assert.equal(drawn.text, '-4°C');
  assert.equal(drawn.svgs, 1, 'a host icon, drawn as a host component');
  assert.equal(drawn.images, 0, 'never an image the app supplied');
  assert.equal(drawn.anchors, 0, 'never a link');
  assert.match(drawn.tone, /is-caution/, 'a named role, not a colour the app chose');

  // Publishing again replaces rather than accumulates.
  await frameFor(page, 'Weather').frameLocator('iframe').locator('#state').waitFor();
  await inApp(page, 'weather-fixture', () => window.republish());
  await page.waitForFunction(
    () => document.querySelector('.topbar-status')?.textContent.trim() === '3°C',
    undefined,
    { timeout: 5000 },
  );
  assert.equal((await statusItems(page)).length, 1, 'one item, changed, not two');

  // --- T13 (the refusals), T18: what the host will not draw -----------------
  const refusals = await inApp(page, 'weather-fixture', () => window.tryForbidden());
  for (const result of refusals) {
    assert.match(result, /^refused: /, `the host refused it: ${result}`);
  }
  assert.match(refusals[0], /icon is one of/);
  assert.match(refusals[1], /Unknown top bar item/);
  assert.match(refusals[2], /at most 12 characters/);
  assert.match(refusals[3], /At most 3 top bar items/);
  assert.equal((await statusItems(page)).length, 1, 'and drew none of them');

  // --- T12: an app without the grant cannot publish at all ------------------
  assert.equal(
    await inApp(page, 'notes-fixture', () => window.tryUngranted()),
    'refused: Top bar capability was not granted',
  );
  assert.equal((await statusItems(page)).length, 1, 'nothing of Notes’ reached the bar');

  // --- T15: clicking an item raises the window that published it ------------
  await frameFor(page, 'Notes').locator('.window-bar').click();
  await inFront(page, 'Notes');
  await page.locator('.topbar-status').first().click();
  await inFront(page, 'Weather');

  // --- An app's own tabs stand in the bar of its window ---------------------
  // They need no grant, which Notes does not have: the bar they go in belongs
  // to the window the app is already in.
  await fromRail(page, 'Notes');
  await inFront(page, 'Notes');
  const notesWindow = frameFor(page, 'Notes');
  const tabs = notesWindow.locator('.window-bar').getByRole('navigation', { name: 'Notes' });
  const said = (text) =>
    notesWindow.frameLocator('iframe').locator('#state').filter({ hasText: text }).waitFor();
  const currentTab = (name) =>
    tabs.locator('[aria-current="page"]').filter({ hasText: name }).waitFor({ timeout: 5000 });
  assert.equal(await tabs.count(), 0, 'no row until the app hands one over');
  assert.equal(await inApp(page, 'notes-fixture', () => window.publishTabs()), true);
  await currentTab('Today');
  assert.deepEqual(await tabs.getByRole('button').allInnerTexts(), ['Today', 'Week', 'Archive']);
  assert.equal(
    await notesWindow.locator('.window-bar').getByRole('status').innerText(),
    'Showing today',
  );
  assert.deepEqual(
    await tabs.evaluate((node) => ({
      marks: node.querySelectorAll('svg').length,
      foreign: node.querySelectorAll('img, a').length,
    })),
    { marks: 2, foreign: 0 },
    'the marks are the host’s, and a name it does not have is left out',
  );
  await page.screenshot({ path: path.join(shots, 'app-tabs.png') });

  // A press tells the app, and the app says where it went. The keyboard goes
  // back to the app with it, so its own shortcuts go on working.
  await tabs.getByRole('button', { name: 'Week' }).click();
  await currentTab('Week');
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'IFRAME');
  // From the keyboard the focus stays in the row, one key from the next tab.
  await tabs.getByRole('button', { name: 'Today' }).focus();
  await page.keyboard.press('Enter');
  await currentTab('Today');
  assert.equal(await page.evaluate(() => document.activeElement?.innerText), 'Today');

  // The bar shows what the app shows. An app that stays where it is (a form
  // half filled in) leaves its bar saying so.
  await inApp(page, 'notes-fixture', () => window.publishTabs({ active: 'week', follow: false }));
  await currentTab('Week');
  await tabs.getByRole('button', { name: 'Archive' }).click();
  await said('asked for archive');
  assert.equal(await tabs.locator('[aria-current="page"]').innerText(), 'Week');

  // The one action beside them says whose it is.
  await notesWindow.getByRole('button', { name: 'New reading (Notes)', exact: true }).click();
  await said('did new');

  // What the host will not take, said to the app rather than half drawn.
  const badTabs = await inApp(page, 'notes-fixture', () => window.tryForbiddenTabs());
  assert.match(badTabs[0], /^refused: At most 8 tabs/);
  assert.match(badTabs[1], /^refused: A tab label is at most 32 characters/);
  assert.match(badTabs[2], /^refused: Unknown fields: href/);
  assert.match(badTabs[3], /^refused: The active tab is one of the tabs/);
  assert.equal(await tabs.getByRole('button').count(), 3, 'and what was there is still there');

  // They are this window's. Another window in front has none of them, and an
  // empty list takes them down.
  assert.equal(await frameFor(page, 'Weather').locator('.window-tabs').count(), 0);
  await inApp(page, 'notes-fixture', () => window.takeTabsDown());
  await tabs.waitFor({ state: 'detached' });

  // --- T07, T08, T09: a window the shape its app says it is -----------------
  await openApp(page, 'Calc');
  await inFront(page, 'Calc');
  const calc = frameFor(page, 'Calc');
  const geometry = await calc.evaluate((node) => ({
    width: Math.round(node.offsetWidth),
    height: Math.round(node.offsetHeight),
    left: Math.round(node.offsetLeft),
    top: Math.round(node.offsetTop),
  }));
  assert.equal(geometry.width, 320, 'the declared width is what it opened at');
  assert.equal(geometry.height, 460, 'and the declared height');
  assert.equal(await calc.locator('.window-grip').count(), 0, 'no grips on a fixed-size window');
  assert.equal(
    await calc.getByRole('button', { name: /Maximize Calc/ }).count(),
    0,
    'and no maximize button it could not honour',
  );
  assert.equal(
    await frameFor(page, 'Notes')
      .getByRole('button', { name: /Maximize Notes/ })
      .count(),
    1,
    'while an ordinary window still has one',
  );
  await page.screenshot({ path: path.join(shots, 'fixed-size-window.png') });

  // Double-clicking the title bar does nothing either.
  await calc.locator('.window-bar').dblclick();
  await page.waitForTimeout(400);
  assert.deepEqual(
    await calc.evaluate((node) => ({
      width: Math.round(node.offsetWidth),
      height: Math.round(node.offsetHeight),
    })),
    { width: 320, height: 460 },
    'a double-click on the bar does not maximize it',
  );

  // It still moves: fixed-size is not nailed down.
  const bar = await calc.locator('.window-bar').boundingBox();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width / 2 - 180, bar.y + bar.height / 2 + 60, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const moved = await calc.evaluate((node) => ({
    width: Math.round(node.offsetWidth),
    left: Math.round(node.offsetLeft),
  }));
  assert.equal(moved.width, 320, 'moving it did not resize it');
  assert.ok(moved.left < geometry.left - 100, `it moved: ${geometry.left} → ${moved.left}`);

  // T09's other half: a place it has been put beats the declared size.
  await page.reload();
  await page.locator('.window-frame:has(.window-title:text-is("Calc"))').waitFor();
  const reopened = await frameFor(page, 'Calc').evaluate((node) => ({
    left: Math.round(node.offsetLeft),
    width: Math.round(node.offsetWidth),
  }));
  assert.equal(reopened.width, 320);
  assert.ok(
    Math.abs(reopened.left - moved.left) <= 2,
    `it came back where it was left: ${moved.left} → ${reopened.left}`,
  );

  // --- T10: the maximize glyph is a square, and restore is distinguishable --
  const notes = frameFor(page, 'Notes');
  const glyph = () =>
    notes
      .locator('.window-controls button[aria-pressed]')
      .locator('svg')
      .evaluate((node) => node.innerHTML);
  const atRest = await glyph();
  await page.screenshot({ path: path.join(shots, 'maximize-glyph.png') });
  // Said before another window covers Weather, so what the bar carries while it
  // is covered can only have come from the app as it was.
  const covered = '3°C';
  await inApp(page, 'weather-fixture', () => window.republish());
  await page.waitForFunction(
    (want) => document.querySelector('.topbar-status')?.textContent.trim() === want,
    covered,
    { timeout: 5000 },
  );
  await notes.locator('.window-controls button[aria-pressed]').click();
  await page.waitForFunction(
    () => document.querySelector('.window-controls button[aria-pressed="true"]') !== null,
    undefined,
    { timeout: 5000 },
  );
  const whenMaximized = await glyph();
  assert.notEqual(atRest, whenMaximized, 'restore is a different mark, not the same one');
  // One square to fill the desk with; two, offset, to put it back. Both are
  // single-path Phosphor marks, so what separates them is how much outline
  // each draws — the screenshots beside this are the visual record.
  assert.match(atRest, /^<path d="M/, 'the maximize mark is one drawn outline');
  assert.ok(
    whenMaximized.length > atRest.length,
    `restore draws two squares rather than one: ${atRest.length} → ${whenMaximized.length}`,
  );
  await page.screenshot({ path: path.join(shots, 'restore-glyph.png') });
  console.log('maximize glyph:', atRest);
  console.log('restore glyph:', whenMaximized);

  // --- One bar: a window that fills the stage has the only one --------------
  // Its bar stands where the top bar was. The top bar lays its right-hand items
  // beside that window's controls and folds search into an icon among them.
  const over = page.locator('.topbar.is-over-window');
  await over.waitFor();
  assert.equal(await page.locator('.topbar .desktop-switcher').count(), 0);
  const [stageBar, windowBar, side, controls] = await Promise.all(
    [
      over,
      notes.locator('.window-bar'),
      over.locator('.topbar-side'),
      notes.locator('.window-controls'),
    ].map((part) => part.boundingBox()),
  );
  assert.ok(Math.abs(stageBar.y - windowBar.y) <= 1, 'the two share a line');
  assert.ok(side.x + side.width <= controls.x + 1, 'and nothing lies over the controls');
  await over.locator('.searchbox-compact button').click();
  const floating = over.getByRole('searchbox', { name: 'Search' });
  await floating.waitFor();
  await page.keyboard.press('Escape');
  await floating.waitFor({ state: 'detached' });

  // Covering a window does not end what it was doing: Weather has not started
  // again behind this one, so the bar still says what it last published.
  assert.equal((await page.locator('.topbar-status').innerText()).trim(), covered);
  await notes.locator('.window-controls button[aria-pressed]').click();
  await over.waitFor({ state: 'detached' });

  // --- T14: closing the window takes its items with it ----------------------
  assert.equal((await page.locator('.topbar-status').innerText()).trim(), covered);
  await fromRail(page, 'Weather');
  await inFront(page, 'Weather');
  await frameFor(page, 'Weather')
    .getByRole('button', { name: /Close Weather/ })
    .click();
  await page.waitForFunction(
    () => document.querySelectorAll('.topbar-status').length === 0,
    undefined,
    {
      timeout: 5000,
    },
  );

  // --- T03: an app's own page has one bar, and it names the app -------------
  await page.goto(`${base}/app/calc-fixture`);
  await page.locator('.app-titlebar').waitFor();
  await page.locator('.app-titlebar .window-title', { hasText: 'Calc' }).waitFor();
  await over.waitFor();
  assert.equal(await page.locator('.topbar-name').count(), 0, 'named once');
  // The same bar as its window has, so its tabs have the same place in it.
  const pageTabs = page.locator('.app-titlebar').getByRole('navigation', { name: 'Calc' });
  await page.frameLocator('iframe').locator('#state').filter({ hasText: 'no top bar' }).waitFor();
  assert.equal(await inApp(page, 'calc-fixture', () => window.publishTabs()), true);
  await pageTabs.getByRole('button', { name: 'Week' }).click();
  await pageTabs.locator('[aria-current="page"]').filter({ hasText: 'Week' }).waitFor();

  // --- T01: on a phone the bar is the mark, search and the bell -------------
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await phone.addInitScript(() => {
    try {
      localStorage.setItem('vela.welcome.v1', 'done');
    } catch {
      /* not the hub page */
    }
  });
  const small = await phone.newPage();
  await small.goto(`${base}/library`);
  await small.locator('.workspace-header').waitFor();
  const top = small.locator('.topbar');
  assert.equal(await top.count(), 1);
  assert.equal(await top.getByRole('button', { name: 'Show the desk' }).count(), 1, 'the mark');
  assert.equal(await top.getByRole('searchbox', { name: 'Search' }).count(), 1, 'search');
  assert.equal(await top.getByRole('button', { name: /notification/i }).count(), 1, 'the bell');
  assert.equal(await top.locator('.topbar-clock').count(), 0, 'and not what a phone shows itself');
  assert.equal(
    await small
      .locator('.workspace-header .searchbox, .workspace-header .searchbox-compact')
      .count(),
    0,
    'the page header repeats none of it',
  );
  assert.equal(await small.locator('.workspace-header .notif-wrap').count(), 0);
  await small.screenshot({ path: path.join(shots, 'phone-bar.png') });

  // An app on a phone has the bar too, and its tabs with it. They keep to the
  // bar: a row too long for it scrolls, and nothing goes off the screen.
  await small.goto(`${base}/app/notes-fixture`);
  await small.frameLocator('iframe').locator('#state').filter({ hasText: 'no top bar' }).waitFor();
  assert.equal(await inApp(small, 'notes-fixture', () => window.publishTabs()), true);
  const smallTabs = small.locator('.app-titlebar').getByRole('navigation', { name: 'Notes' });
  await smallTabs.getByRole('button', { name: 'Week' }).click();
  await smallTabs.locator('[aria-current="page"]').filter({ hasText: 'Week' }).waitFor();
  assert.ok(
    await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'the tabs do not widen the page',
  );
  await small.screenshot({ path: path.join(shots, 'phone-app-tabs.png') });
  await phone.close();

  assert.deepEqual(errors, [], 'the dashboard reported no page errors');
  console.log('top bar: ok');
} finally {
  await browser?.close();
  server.kill();
}
