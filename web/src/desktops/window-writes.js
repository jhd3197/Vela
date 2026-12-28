// What was done to the windows here, on its way to the server.
//
// The screen changes at once and the server is told afterwards, so for a moment
// the two disagree. The danger is in the answers: each one carries the window as
// it was when *that* change was written. Taken at its word, the answer to the
// change before last puts a window back where it had just left. On a busy
// computer that was a window that hid itself again right after being brought
// back.
//
// So the changes are counted. They go out one at a time, in the order they were
// made, and an answer is used only while nothing newer has been done to its
// window. The newer change brings an answer of its own. There is one line for all
// the windows and not one each, because which of them is in front is something
// they share: the last one to come forward has to be the last one written.
//
// Two things do not wait in it. A window that is closed is closed now, and a page
// that goes away says everything it still had to say.
//
// How the windows are arranged, and which one is selected, have a line of their
// own each, under a name no window has.
import { stackOrder, withoutView } from './window-state.js';

/** Their places among the windows' ids. */
export const ARRANGEMENT = 'arrangement';
export const SELECTION = 'selection';

/** How long a drag has to pause before where it has got to is written. */
const PAUSE_MS = 200;

/**
 * `send(viewId, patch)` writes one change and resolves to the saved window.
 * `settle(saved)` is called with the ones that are still news.
 */
export function createWindowWrites({ send, settle, pause = PAUSE_MS }) {
  /** The line: what is not written yet, one entry for each window, in order. */
  const waiting = new Map();
  /** The write the line is waiting for, until it is answered. */
  let writing = null;
  /** The last thing asked for each window, until it is answered. */
  const underway = new Map();
  const counts = new Map();

  const count = (viewId) => counts.get(viewId) || 0;
  const changed = (viewId) => counts.set(viewId, count(viewId) + 1);

  /** Ask now. Resolves to the answer, or to null if there was none. */
  function ask(viewId, work) {
    const answer = (async () => work())()
      .catch(() => null)
      .then((result) => {
        if (underway.get(viewId) === answer) underway.delete(viewId);
        return result;
      });
    underway.set(viewId, answer);
    return answer;
  }

  /** Out of the line, whatever was in it for a window. */
  function take(viewId) {
    const entry = waiting.get(viewId);
    clearTimeout(entry?.timer);
    waiting.delete(viewId);
    return entry;
  }

  async function write(viewId) {
    const { patch, at } = take(viewId);
    const saved = await ask(viewId, () => send(viewId, patch));
    if (saved && count(viewId) === at) settle(saved);
  }

  /** The next one in the line that is not still being changed. */
  function advance() {
    if (writing) return;
    const next = [...waiting].find(([, entry]) => entry.ready);
    if (!next) return;
    writing = write(next[0]).finally(() => {
      writing = null;
      advance();
    });
  }

  /** Nothing more is coming for this one. */
  function finish(entry) {
    clearTimeout(entry.timer);
    entry.ready = true;
    advance();
  }

  return {
    /** Something was done to a window. Written now, or once a drag pauses. */
    add(viewId, patch, { immediate = false } = {}) {
      changed(viewId);
      const entry = waiting.get(viewId) || { patch: {}, ready: false };
      Object.assign(entry.patch, patch);
      entry.at = count(viewId);
      if (patch.raise) {
        // It comes forward over the ones that came forward before it, so they
        // are written first and it goes to the end.
        waiting.delete(viewId);
        for (const other of waiting.values()) if (other.patch.raise) other.ready = true;
      }
      waiting.set(viewId, entry);
      clearTimeout(entry.timer);
      if (immediate || entry.ready) finish(entry);
      else entry.timer = setTimeout(() => finish(entry), pause);
    },

    /** A drag has ended, so there is no pause to wait for. */
    writeNow(viewId) {
      if (waiting.has(viewId)) finish(waiting.get(viewId));
    },

    /**
     * A window is closed: what was not written yet no longer matters, and
     * `end()` goes out now. A change that reaches the server after it finds no
     * window and does nothing. Resolves either way.
     */
    close(viewId, end) {
      take(viewId);
      changed(viewId);
      return ask(viewId, end);
    },

    /**
     * The windows are arranged another way, or another one is selected. `save()`
     * goes out once the one before it is answered, so the last one asked for is
     * the one that stays. Resolves to what it returned and whether it is still
     * news.
     */
    async inTurn(name, save) {
      changed(name);
      const at = count(name);
      const before = underway.get(name);
      const answer = await ask(name, async () => {
        await before;
        return save();
      });
      return { answer, latest: count(name) === at };
    },

    /** Everything done so far is written and answered once this resolves. */
    async flush() {
      for (const entry of waiting.values()) entry.ready = true;
      advance();
      while (writing) await writing;
      await Promise.all(underway.values());
    },

    /**
     * The page is going away. What has not been written is written now. It is
     * the last resort and not a promise: Vela's service worker goes with the
     * page, and takes some of these with it.
     */
    leave() {
      for (const viewId of [...waiting.keys()]) write(viewId);
    },

    /**
     * Taken before asking the server for every window at once. The function it
     * returns says, for one window, the arrangement or the selection, whether
     * that answer can already be old.
     */
    mark() {
      const then = new Map(counts);
      return (viewId) =>
        waiting.has(viewId) || underway.has(viewId) || count(viewId) !== (then.get(viewId) || 0);
    },
  };
}

/**
 * A fresh list of everything that is open, taken in without undoing what was
 * done here since it was asked for. A window somebody moved stays where they put
 * it, one they closed stays closed, the one they went to stays selected, and the
 * rest of it is news.
 */
export function takeIn(previous, fresh, outdated) {
  const from = (name) => (outdated(name) ? previous : fresh).layout;
  let layout = { ...from(ARRANGEMENT), selectedView: from(SELECTION).selectedView };
  const views = [];
  const closed = [];
  for (const view of fresh.views) {
    if (!outdated(view.id)) {
      views.push(view);
      continue;
    }
    const mine = previous.views.find((entry) => entry.id === view.id);
    if (mine) views.push({ ...view, window: mine.window });
    else closed.push(view.id);
  }
  const next = stackOrder(views).pop()?.id;
  for (const id of closed) layout = withoutView(layout, id, next);
  return { views, layout };
}
