/**
 * What is done to a window, and the server's answers to it.
 *
 * The screen changes first and the server is told afterwards. On a busy
 * computer the answers come late, and each one describes the window as it was
 * when that change was written. The version that believed every answer hid a
 * window again right after it had been brought back, so what these check is
 * that an answer is only used while nothing newer has happened to the window.
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  ARRANGEMENT,
  createWindowWrites,
  SELECTION,
  takeIn,
} from '../web/src/desktops/window-writes.js';

/** A server that answers when it is told to, and remembers what it was asked. */
function slowServer() {
  const asked = [];
  const send = (viewId, patch) =>
    new Promise((resolve, reject) => {
      asked.push({
        viewId,
        patch,
        answer: (window = patch) => resolve({ id: viewId, window }),
        fail: () => reject(new Error('gone')),
      });
    });
  return { asked, send };
}

/** Lets everything that is already able to run, run. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('what is written for a window', () => {
  test('a drag is one write, holding where it ended', async () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {}, pause: 5 });
    writes.add('a', { bounds: 1 });
    writes.add('a', { bounds: 2 });
    writes.add('a', { raise: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(
      asked.map((entry) => entry.patch),
      [{ bounds: 2, raise: true }],
    );
  });

  test('a drag that has ended is written without waiting for a pause', () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {}, pause: 60_000 });
    writes.writeNow('a');
    assert.equal(asked.length, 0, 'there is nothing to write');
    writes.add('a', { bounds: 1 });
    writes.add('a', { bounds: 2 });
    writes.writeNow('a');
    assert.deepEqual(
      asked.map((entry) => entry.patch),
      [{ bounds: 2 }],
    );
  });

  test('two changes to one window go out one after the other', async () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {} });
    writes.add('a', { minimized: true }, { immediate: true });
    writes.add('a', { minimized: false }, { immediate: true });
    await settled();
    assert.equal(asked.length, 1, 'the second waits, so the server cannot take them out of order');
    asked[0].answer();
    await settled();
    assert.deepEqual(asked[1].patch, { minimized: false });
  });

  test('the last window to come forward is the last one written', async () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {} });
    writes.add('a', { minimized: true }, { immediate: true });
    writes.add('a', { minimized: false, raise: true }, { immediate: true });
    writes.add('b', { raise: true }, { immediate: true });
    asked[0].answer();
    await settled();
    assert.equal(asked.length, 2, 'or the server would put one over the other as it pleased');
    asked[1].answer();
    await settled();
    assert.deepEqual(
      asked.map((entry) => entry.viewId),
      ['a', 'a', 'b'],
    );
  });

  test('a window that comes forward again goes to the end, with all it had waiting', async () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {} });
    writes.add('c', { minimized: true }, { immediate: true });
    writes.add('a', { bounds: 1, raise: true }, { immediate: true });
    writes.add('b', { raise: true }, { immediate: true });
    writes.add('a', { raise: true }, { immediate: true });
    for (let i = 0; i < 3; i++) {
      asked[i].answer();
      await settled();
    }
    assert.deepEqual(
      asked.map((entry) => [entry.viewId, entry.patch]),
      [
        ['c', { minimized: true }],
        ['b', { raise: true }],
        ['a', { bounds: 1, raise: true }],
      ],
    );
  });

  test('a window still being moved holds nobody up, unless it came forward first', async () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {}, pause: 60_000 });
    writes.add('a', { bounds: 1 });
    writes.add('b', { minimized: true }, { immediate: true });
    assert.deepEqual(
      asked.map((entry) => entry.viewId),
      ['b'],
    );
    asked[0].answer();
    await settled();
    writes.add('a', { raise: true });
    writes.add('c', { raise: true }, { immediate: true });
    assert.equal(asked[1].viewId, 'a', 'c is in front of it');
    asked[1].answer();
    await settled();
    assert.equal(asked[2].viewId, 'c');
    asked[2].answer();
    await settled();
  });

  test('flushing writes what is waiting and resolves once it is answered', async () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {}, pause: 60_000 });
    writes.add('a', { bounds: 1 });
    let done = false;
    const flushed = writes.flush().then(() => (done = true));
    await settled();
    assert.equal(asked.length, 1);
    assert.equal(done, false);
    asked[0].answer();
    await flushed;
    assert.equal(done, true);
  });

  test('a write that fails does not hold up the next one', async () => {
    const { asked, send } = slowServer();
    const kept = [];
    const writes = createWindowWrites({
      send,
      settle: (saved) => kept.push(saved),
    });
    writes.add('a', { minimized: true }, { immediate: true });
    writes.add('a', { minimized: false }, { immediate: true });
    await settled();
    asked[0].fail();
    await settled();
    asked[1].answer();
    await settled();
    assert.deepEqual(kept, [{ id: 'a', window: { minimized: false } }]);
  });
});

describe('leaving the page', () => {
  test('says all that was not said yet, and waits for no answer', () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {}, pause: 60_000 });
    writes.add('a', { raise: true }, { immediate: true });
    writes.add('a', { bounds: 2 });
    writes.add('b', { minimized: true }, { immediate: true });
    assert.equal(asked.length, 1);
    writes.leave();
    assert.deepEqual(
      asked.map((entry) => [entry.viewId, entry.patch]),
      [
        ['a', { raise: true }],
        ['a', { bounds: 2 }],
        ['b', { minimized: true }],
      ],
    );
  });

  test('says nothing twice to a page that comes back', async () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {}, pause: 5 });
    writes.add('a', { bounds: 1 });
    writes.leave();
    asked[0].answer();
    await new Promise((resolve) => setTimeout(resolve, 30));
    await writes.flush();
    assert.equal(asked.length, 1);
  });
});

describe('closing a window', () => {
  test('drops what was not written yet, and does not wait for what is', async () => {
    const { asked, send } = slowServer();
    const order = [];
    const kept = [];
    const writes = createWindowWrites({ send, settle: (saved) => kept.push(saved), pause: 20 });
    writes.add('a', { raise: true }, { immediate: true });
    await settled();
    writes.add('a', { bounds: 2 });
    const closed = writes.close('a', async () => {
      order.push('closed');
      return { ok: true };
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(asked.length, 1, 'where a closed window was no longer matters');
    assert.deepEqual(order, ['closed'], 'a page left now has already said it');
    assert.deepEqual(await closed, { ok: true });
    asked[0].answer();
    await settled();
    assert.deepEqual(kept, [], 'a closed window is not put back by its last answer');
    assert.equal(writes.mark()('a'), false, 'and nothing is waited for any more');
  });

  test('a server that cannot be reached does not stop the next window opening', async () => {
    const writes = createWindowWrites({ send: async () => null, settle() {} });
    const closed = writes.close('a', () => Promise.reject(new Error('offline')));
    await writes.flush();
    assert.equal(await closed, null);
  });
});

describe('which answers are used', () => {
  test('a window brought back stays back when the older answer arrives', async () => {
    const { asked, send } = slowServer();
    const kept = [];
    const writes = createWindowWrites({
      send,
      settle: (saved) => kept.push(saved),
    });
    writes.add('a', { minimized: true }, { immediate: true });
    await settled();
    writes.add('a', { minimized: false }, { immediate: true });
    asked[0].answer();
    await settled();
    assert.deepEqual(kept, [], 'the answer to minimizing is old news by now');
    asked[1].answer();
    await settled();
    assert.deepEqual(kept, [{ id: 'a', window: { minimized: false } }]);
  });

  test('a change still being made counts, though it is not written yet', async () => {
    const { asked, send } = slowServer();
    const kept = [];
    const writes = createWindowWrites({
      send,
      settle: (saved) => kept.push(saved),
      pause: 60_000,
    });
    writes.add('a', { raise: true }, { immediate: true });
    await settled();
    writes.add('a', { bounds: 2 });
    asked[0].answer({ bounds: 1 });
    await settled();
    assert.deepEqual(kept, [], 'the window would jump back under the pointer');
    const flushed = writes.flush();
    await settled();
    asked[1].answer();
    await flushed;
    assert.deepEqual(kept, [{ id: 'a', window: { bounds: 2 } }]);
  });
});

describe('a fresh list of every window', () => {
  test('is believed for the windows nobody touched meanwhile', async () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {} });
    writes.add('a', { raise: true }, { immediate: true });
    await settled();
    asked[0].answer();
    await settled();
    const outdated = writes.mark();
    assert.equal(outdated('a'), false);
    assert.equal(outdated('never-touched'), false);
    writes.add('a', { minimized: true }, { immediate: true });
    assert.equal(outdated('a'), true);
    assert.equal(outdated('never-touched'), false);
    await settled();
    asked[1].answer();
    await settled();
    assert.equal(outdated('a'), true, 'it was asked for before that change was written');
    assert.equal(writes.mark()('a'), false, 'a list asked for now has it');
  });

  test('is not believed about a window that is being closed', async () => {
    const writes = createWindowWrites({ send: async () => null, settle() {} });
    let end;
    const before = writes.mark();
    const closed = writes.close('a', () => new Promise((resolve) => (end = resolve)));
    await settled();
    assert.equal(before('a'), true);
    assert.equal(writes.mark()('a'), true, 'the server may not have closed it yet');
    end({ ok: true });
    await closed;
    assert.equal(writes.mark()('a'), false);
  });
});

describe('arranging the windows', () => {
  test('one save after another, and only the last answer is news', async () => {
    const writes = createWindowWrites({ send: async () => null, settle() {} });
    const sent = [];
    const save = (name) => () =>
      new Promise((resolve) => sent.push({ name, answer: () => resolve(name) }));
    const first = writes.inTurn(ARRANGEMENT, save('maximized'));
    const second = writes.inTurn(ARRANGEMENT, save('floating'));
    await settled();
    assert.deepEqual(
      sent.map((entry) => entry.name),
      ['maximized'],
      'the second is built on the revision the first one is given',
    );
    sent[0].answer();
    assert.deepEqual(await first, { answer: 'maximized', latest: false });
    await settled();
    sent[1].answer();
    assert.deepEqual(await second, { answer: 'floating', latest: true });
  });

  test('and the window that is selected has a line of its own', async () => {
    const writes = createWindowWrites({ send: async () => null, settle() {} });
    const before = writes.mark();
    let answer;
    const saved = writes.inTurn(SELECTION, () => new Promise((resolve) => (answer = resolve)));
    await settled();
    assert.equal(before(SELECTION), true, 'a list asked for before that can have the old one');
    assert.equal(writes.mark()(SELECTION), true, 'and one asked for now still can');
    assert.equal(before(ARRANGEMENT), false);
    answer('saved');
    await saved;
    assert.equal(writes.mark()(SELECTION), false);
  });

  test('does not hold up a window, or wait for one', async () => {
    const { asked, send } = slowServer();
    const writes = createWindowWrites({ send, settle() {} });
    let saved = false;
    writes.inTurn(ARRANGEMENT, async () => (saved = true));
    writes.add('a', { raise: true }, { immediate: true });
    await settled();
    assert.equal(saved, true);
    assert.equal(asked.length, 1);
  });
});

describe('taking in a fresh list', () => {
  const layout = (over = {}) => ({
    revision: 1,
    arrangement: 'floating',
    maximizedView: null,
    primaryView: null,
    secondaryView: null,
    dividerRatio: 0.5,
    selectedView: 'a',
    ...over,
  });
  const view = (id, stack, over = {}) => ({ id, title: id, window: { stack, ...over } });
  const only =
    (...ids) =>
    (id) =>
      ids.includes(id);

  test('everything is news when nothing was done here', () => {
    const fresh = { views: [view('a', 1), view('b', 2)], layout: layout({ revision: 5 }) };
    assert.deepEqual(takeIn({ views: [], layout: layout() }, fresh, only()), fresh);
  });

  test('a window keeps the place it was given here, and takes the rest', () => {
    const previous = { views: [view('a', 3, { minimized: false })], layout: layout() };
    const fresh = {
      views: [{ ...view('a', 1, { minimized: true }), title: 'New name' }, view('b', 2)],
      layout: layout(),
    };
    const { views } = takeIn(previous, fresh, only('a'));
    assert.deepEqual(views[0], {
      id: 'a',
      title: 'New name',
      window: { stack: 3, minimized: false },
    });
    assert.deepEqual(views[1], fresh.views[1]);
  });

  test('a window closed here is not brought back, nor is anything about it', () => {
    const fresh = {
      views: [view('a', 1), view('b', 2), view('c', 3)],
      layout: layout({ arrangement: 'maximized', maximizedView: 'c', selectedView: 'c' }),
    };
    const previous = { views: [view('a', 1), view('b', 2)], layout: layout() };
    const taken = takeIn(previous, fresh, only('c'));
    assert.deepEqual(
      taken.views.map((entry) => entry.id),
      ['a', 'b'],
    );
    assert.equal(taken.layout.arrangement, 'floating');
    assert.equal(taken.layout.selectedView, 'b');
  });

  test('an arrangement being saved stays, and the window in front is still news', () => {
    const previous = {
      views: [view('a', 1)],
      layout: layout({ arrangement: 'maximized', maximizedView: 'a' }),
    };
    const fresh = {
      views: [view('a', 1), view('b', 2)],
      layout: layout({ selectedView: 'b' }),
    };
    const taken = takeIn(previous, fresh, only(ARRANGEMENT));
    assert.equal(taken.layout.maximizedView, 'a');
    assert.equal(taken.layout.selectedView, 'b');
  });

  test('the window somebody went to stays selected, and the arrangement is still news', () => {
    const views = [view('a', 1), view('b', 2)];
    const previous = { views, layout: layout({ selectedView: 'b' }) };
    const fresh = { views, layout: layout({ revision: 4, selectedView: 'a' }) };
    const taken = takeIn(previous, fresh, only(SELECTION));
    assert.equal(taken.layout.selectedView, 'b', 'a key pressed now is about this one');
    assert.equal(taken.layout.revision, 4);
  });
});
