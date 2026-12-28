/**
 * What the desk reads out of what apps publish.
 *
 * The Today card, the bell, the rail's dots and All apps all read one list. The
 * rules for reading it live apart from React so they can be asked the awkward
 * questions here: a list from yesterday, an app that says nothing, two flagged
 * widgets that are one app asking once.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  boardsToSave,
  defaultBoards,
  isArranged,
  repairBoards,
  withoutArrangement,
  withWidgets,
} from '../web/src/desk/boards.js';
import {
  cardHeight,
  linesThatFit,
  ROW_GAP,
  ROW_HEIGHT,
  rowsThatFit,
} from '../web/src/desk/grid/size.js';
import { backedUp } from '../web/src/desk/metrics.js';
import { dayLines, flagged, isStale, progressBeside } from '../web/src/desk/summaries.js';

const NOW = Date.parse('2026-12-27T10:00:00Z');
const MINUTE = 60 * 1000;
const ago = (minutes) => new Date(NOW - minutes * MINUTE).toISOString();

const entry = (appId, id, summary, over = {}) => ({
  appId,
  appName: appId[0].toUpperCase() + appId.slice(1),
  id,
  name: id === 'today' ? 'Today' : 'Agenda',
  layout: 'list',
  updatedAt: ago(5),
  summary,
  ...over,
});
const lines = (widgets, options = {}) =>
  dayLines(widgets, { now: NOW, ...options }).map((line) => [line.label, line.detail]);

test('a summary is old after an hour, unless its app said how long it holds', () => {
  assert.equal(isStale({ updatedAt: ago(59), summary: {} }, NOW), false);
  assert.equal(isStale({ updatedAt: ago(61), summary: {} }, NOW), true);
  const until = (when) => ({ updatedAt: ago(600), summary: { expiresAt: when } });
  assert.equal(isStale(until('2026-12-28T00:00:00Z'), NOW), false, 'written at midnight, right all day');
  assert.equal(isStale(until('2026-12-27T09:59:00Z'), NOW), true);
  assert.equal(isStale(until('soon'), NOW), true, 'an unreadable time is no promise');
  // Never published is not old. There is nothing there to be wrong.
  assert.equal(isStale({ updatedAt: null, summary: null }, NOW), false);
  assert.equal(isStale(undefined, NOW), false);
});

test('an app asks for somebody once, and not at all while it is put aside', () => {
  const asks = (appId, id, over) => entry(appId, id, { attention: true }, over);
  const list = [
    asks('garden', 'today'),
    asks('garden', 'plants'),
    entry('notes', 'recent', { value: '3' }),
    asks('tasks', 'today', { snoozedUntil: '2026-12-27T11:00:00Z' }),
    entry('quiet', 'today', null),
  ];
  assert.deepEqual(
    flagged(list).map((item) => [item.appId, item.id]),
    [['garden', 'today']],
  );
  assert.deepEqual(flagged(undefined), []);
});

test('an agenda is a line for each thing in it, and a day is one line for the app', () => {
  const agenda = entry('calendar', 'agenda', {
    rows: [
      { label: 'Pancakes', detail: 'Today, 9:30 AM' },
      { label: 'Museum', detail: 'Today, 3:00 PM' },
    ],
  });
  const tasks = entry('tasks', 'today', {
    badge: '5',
    rows: [{ label: 'Pay the deposit', detail: 'Trip' }, { label: 'Water the plants' }, { label: '3 more' }],
  });
  const steps = entry('health', 'today', { value: '4,210', unit: 'steps' });
  assert.deepEqual(lines([tasks, steps, agenda]), [
    ['Pancakes', 'Today, 9:30 AM'],
    ['Museum', 'Today, 3:00 PM'],
    // The badge counts everything; the rows only show what fits.
    ['Pay the deposit', 'and 4 more'],
    ['Health', '4,210 steps'],
  ]);
  // A figure that has a name of its own keeps it.
  assert.deepEqual(lines([{ ...steps, name: 'Steps today' }]), [['Steps today', '4,210 steps']]);
  // Every line leads to the app it came from.
  assert.deepEqual(
    dayLines([agenda], { now: NOW }).map(({ key, appId }) => [key, appId]),
    [
      ['calendar:agenda:0', 'calendar'],
      ['calendar:agenda:1', 'calendar'],
    ],
  );
  // An app with a card of its own on this desk is not said a second time.
  assert.deepEqual(lines([agenda, tasks], { shown: new Set(['tasks:today']) }), [
    ['Pancakes', 'Today, 9:30 AM'],
    ['Museum', 'Today, 3:00 PM'],
  ]);
});

test('a day with nothing in it says so once, in the words its app chose', () => {
  const empty = entry('calendar', 'agenda', { rows: [{ label: 'Nothing planned' }] });
  assert.deepEqual(lines([empty]), [['Nothing planned', '']]);
  // Said only while there is nothing else to say.
  const garden = entry('garden', 'today', { rows: [{ label: 'Boston fern', detail: 'Water' }] });
  assert.deepEqual(lines([empty, garden]), [['Boston fern', 'Water']]);
  // One row with nothing beside it is how a `today` says there is nothing.
  assert.deepEqual(lines([entry('tasks', 'today', { rows: [{ label: 'All done' }] })]), []);
  // Other widgets are cards. They are not the day.
  assert.deepEqual(lines([entry('notes', 'recent', { rows: [{ label: 'Bread', detail: '2:13 AM' }] })]), []);
  assert.deepEqual(lines([entry('notes', 'today', null)]), []);
  assert.deepEqual(lines(null), []);
});

test('yesterday’s agenda is not read out as today’s', () => {
  const old = entry(
    'calendar',
    'agenda',
    { rows: [{ label: 'Dentist', detail: 'Today, 3:00 PM' }], expiresAt: '2026-12-27T00:00:00Z' },
    { updatedAt: ago(900) },
  );
  assert.deepEqual(lines([old]), [['Open Calendar to see today', '']]);
  const tasks = entry('tasks', 'today', { rows: [{ label: 'Pay', detail: 'Trip' }] }, { updatedAt: ago(90) });
  assert.deepEqual(lines([tasks]), []);
});

test('a list is shown with how far along the same app is, when that is known and current', () => {
  const today = entry('tasks', 'today', { rows: [] });
  const done = entry('tasks', 'progress', { progress: 40, value: '2 of 5', unit: 'done' }, { layout: 'progress' });
  assert.deepEqual(progressBeside([today, done], today, NOW), { percent: 40, said: '2 of 5 done' });
  assert.equal(progressBeside([today], today, NOW), null);
  assert.equal(progressBeside([today, { ...done, updatedAt: ago(90) }], today, NOW), null);
  assert.equal(progressBeside([today, { ...done, appId: 'other' }], today, NOW), null);
  assert.equal(progressBeside([done], done, NOW), null, 'not beside itself');
});

test('a card shows whole lines, and one that is short says how many are left out', () => {
  const desk = { phone: false, arranging: false };
  assert.equal(cardHeight(1, desk), ROW_HEIGHT.desktop);
  assert.equal(cardHeight(2, desk), 2 * ROW_HEIGHT.desktop + ROW_GAP.desktop);
  assert.ok(cardHeight(2, { phone: true }) < cardHeight(2, desk));
  assert.ok(cardHeight(2, { ...desk, arranging: true }) < cardHeight(2, desk), 'the header takes some');

  const size = { taken: 50, line: 40 };
  assert.equal(linesThatFit(1, desk, size), 2);
  assert.equal(linesThatFit(2, desk, size), 6);
  assert.equal(linesThatFit(1, desk, { taken: 149, line: 40 }), 1, 'never none');
  // All of them when they fit; one fewer than would fit when they do not,
  // because the line that says so needs room as well.
  assert.equal(rowsThatFit(2, 1, desk, size), 2);
  assert.equal(rowsThatFit(3, 1, desk, size), 1);
  assert.equal(rowsThatFit(0, 1, desk, size), 0);
});

test('a backup is dated by the clock today and by the day after that', () => {
  const now = new Date(2026, 11, 27, 10, 0);
  assert.match(backedUp(new Date(2026, 11, 27, 3, 0), now), /^Backed up at 3:00/);
  assert.equal(backedUp(new Date(2026, 11, 26, 23, 50), now), 'Backed up yesterday');
  assert.equal(backedUp(new Date(2026, 11, 20, 3, 0), now), 'Backed up 7 days ago');
  for (const never of [null, undefined, '', 'nonsense']) {
    assert.equal(backedUp(never, now), 'Not backed up yet');
  }
});

test('a board nobody arranged is not saved as if somebody had', () => {
  const boards = defaultBoards();
  assert.equal(isArranged(boards, 'desktop'), false);
  assert.deepEqual(boardsToSave(boards), {
    version: 1,
    desktop: { cols: 6, widgets: null },
    phone: { cols: 2, widgets: null },
  });

  // Moving something on one board makes that board somebody's own, not both.
  const moved = withWidgets(boards, 'desktop', [{ ...boards.desktop.widgets[0], x: 3 }]);
  assert.equal(isArranged(moved, 'desktop'), true);
  assert.equal(isArranged(moved, 'phone'), false);
  assert.equal(boardsToSave(moved).desktop.widgets.length, 1);
  assert.equal(boardsToSave(moved).phone.widgets, null);

  // Emptied is an arrangement too. Resetting is not: that gives it back.
  assert.deepEqual(boardsToSave(withWidgets(boards, 'phone', [])).phone.widgets, []);
  assert.equal(boardsToSave(withoutArrangement(moved, 'desktop')).desktop.widgets, null);

  // A board from an engine that does not say was saved by somebody.
  assert.equal(isArranged({ desktop: { cols: 6, widgets: [] } }, 'desktop'), true);
  assert.equal(repairBoards(boards).desktop.arranged, false);
  assert.equal(repairBoards(moved).desktop.arranged, true);
});
