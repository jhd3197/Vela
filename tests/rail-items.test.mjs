/**
 * What the rail lists.
 *
 * One list of what somebody pinned and what is open besides, where an app that
 * is both is there once. The rail, its tooltips and its drop line all read
 * these rules, and none of them needs a browser to be checked.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { pinDropIndex, railItems, windowPlace, windowState } from '../web/src/shell/rail-items.js';

const app = (id, appId, position, over = {}) => ({
  id,
  kind: 'app',
  appId,
  position,
  available: true,
  window: { minimized: false },
  ...over,
});
const tool = (id, surface, position) => ({
  id,
  kind: 'host',
  surface,
  position,
  available: true,
  window: { minimized: false },
});
const pin = (id, kind = 'app') => ({ kind, id });

test('a pinned app that is open is one entry, and the rest follow in the order they opened', () => {
  const views = [app('v3', 'garden', 3), app('v1', 'tasks', 1), app('v2', 'notes', 2)];
  const { pinned, open } = railItems({ pins: [pin('notes'), pin('budget')], views });
  assert.deepEqual(
    pinned.map((entry) => [entry.pin.id, entry.view?.id || null]),
    [
      ['notes', 'v2'],
      ['budget', null],
    ],
  );
  assert.deepEqual(
    open.map((view) => view.id),
    ['v1', 'v3'],
  );
  // Coming forward does not move an icon: the order is when each was opened.
  const again = railItems({ pins: [pin('notes')], views, selectedView: 'v3' });
  assert.deepEqual(
    again.open.map((view) => view.id),
    ['v1', 'v3'],
  );
});

test('a second window of a pinned app is listed after it, and the pin stands for the one in front', () => {
  const views = [app('v1', 'notes', 1), app('v2', 'notes', 2)];
  const { pinned, open } = railItems({ pins: [pin('notes')], views, selectedView: 'v2' });
  assert.equal(pinned[0].view.id, 'v2');
  assert.deepEqual(
    open.map((view) => view.id),
    ['v1'],
  );
});

test('a Vela tool is pinned by its own name, and Settings is the button at the foot', () => {
  const views = [tool('v1', 'files', 1), tool('v2', 'settings', 2)];
  const { pinned, open, settings } = railItems({ pins: [pin('files', 'core')], views });
  assert.equal(pinned[0].view.id, 'v1');
  assert.deepEqual(open, []);
  assert.equal(settings.id, 'v2');
  // Unless somebody pinned it, and then that is where it is.
  const own = railItems({ pins: [pin('settings', 'core')], views });
  assert.equal(own.pinned[0].view.id, 'v2');
  assert.equal(own.settings, null);
  // An app named after a tool is not that tool.
  const named = railItems({ pins: [pin('files')], views: [tool('v1', 'files', 1)] });
  assert.equal(named.pinned[0].view, null);
});

test('an app on a page of its own is listed once, and only when nothing else names it', () => {
  assert.equal(railItems({ pageAppId: 'notes' }).page, 'notes');
  assert.equal(railItems({ pins: [pin('notes')], pageAppId: 'notes' }).page, null);
  assert.equal(railItems({ views: [app('v1', 'notes', 1)], pageAppId: 'notes' }).page, null);
  assert.deepEqual(railItems(), { pinned: [], open: [], page: null, settings: null });
});

test('the mark beside an icon says where its window is', () => {
  const view = app('v1', 'notes', 1);
  assert.equal(windowPlace(null, {}), null);
  assert.equal(windowPlace(view, { selectedView: 'v1' }), 'front');
  assert.equal(windowPlace(view, { selectedView: 'v2' }), 'open');
  // Another page on the stage: nothing on the desk is in front.
  assert.equal(windowPlace(view, { selectedView: 'v1' }, false), 'open');
  const down = app('v1', 'notes', 1, { window: { minimized: true } });
  assert.equal(windowPlace(down, { selectedView: 'v1' }), 'minimized');
});

test('a tooltip says what the window is doing', () => {
  const view = app('v1', 'notes', 1);
  assert.equal(windowState(view, { arrangement: 'floating', selectedView: 'v1' }), 'In front');
  assert.equal(windowState(view, { arrangement: 'floating', selectedView: 'v2' }), 'Open');
  assert.equal(windowState(view, { arrangement: 'maximized', maximizedView: 'v1' }), 'Maximized');
  const split = { arrangement: 'split', primaryView: 'v1', secondaryView: 'v2' };
  assert.equal(windowState(view, split), 'Left half');
  assert.equal(windowState(app('v2', 'tasks', 2), split), 'Right half');
  assert.equal(
    windowState(app('v1', 'notes', 1, { available: false }), { selectedView: 'v1' }),
    'Needs reopening',
  );
  assert.equal(windowState(app('v1', 'notes', 1, { window: { minimized: true } }), {}), 'Minimized');
});

test('a dropped pin lands between two icons, down a rail or along one', () => {
  const down = [0, 48, 96].map((top) => ({ top, height: 46 }));
  assert.equal(pinDropIndex(-20, down), 0);
  assert.equal(pinDropIndex(22, down), 0);
  assert.equal(pinDropIndex(24, down), 1);
  assert.equal(pinDropIndex(119, down), 3);
  const along = [0, 48, 96].map((left) => ({ left, width: 46 }));
  assert.equal(pinDropIndex(60, along, 'x'), 1);
  assert.equal(pinDropIndex(5000, along, 'x'), 3);
  assert.equal(pinDropIndex(10, []), 0);
});
