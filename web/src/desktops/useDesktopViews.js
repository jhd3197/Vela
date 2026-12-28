// What is open on the selected desktop, and the things you can do to it.
//
// The server is the record; this is a copy of it that reacts quickly. Moving a
// window updates the copy first and writes afterwards, because a window that
// waited for a round trip before following the pointer is a window that feels
// broken. Anything that can fail meaningfully — opening, saving a layout —
// reports its failure rather than pretending, and a window that could not be
// closed comes back.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { desktopsApi } from './desktopsApi.js';
import { exitPatch, freeSlotFor, snapPatch, swapPatch, vacatePatch } from './snap.js';
import {
  isPlaced,
  maximizePatch,
  minimizePatch,
  restorePatch,
  stackOrder,
  withChange,
  withoutView,
} from './window-state.js';
import { restoreFromSnapshot, showDesktopSnapshot, vacateAllPatch } from './window-commands.js';
import { ARRANGEMENT, SELECTION, createWindowWrites, takeIn } from './window-writes.js';

const EMPTY = {
  views: [],
  layout: {
    revision: 0,
    arrangement: 'floating',
    maximizedView: null,
    primaryView: null,
    secondaryView: null,
    dividerRatio: 0.5,
    selectedView: null,
  },
};

/**
 * `desktopId` is null until it is known which desktop this is. `unavailable` is
 * the reason when that could not be found out.
 */
export default function useDesktopViews(desktopId, unavailable = null) {
  const [state, setState] = useState({ ...EMPTY, loaded: false, error: null });
  // The desktop being looked at now. An answer about the one that was left can
  // still arrive, and it is not about anything on this screen.
  const here = useRef(desktopId);
  here.current = desktopId;
  // The arrangement a save has to be built on: the last one the server told.
  const revision = useRef(0);
  // What was done to these windows, on its way to the server. One for each
  // desktop, so nothing is ever written to the one that was left.
  const writes = useMemo(
    () =>
      createWindowWrites({
        send: (viewId, patch) => desktopsApi.updateView(desktopId, viewId, patch),
        // The server owns the stacking order, so a raise has to come back
        // rather than being guessed at locally.
        settle: (saved) =>
          setState((previous) => ({
            ...previous,
            views: previous.views.map((view) => (view.id === saved.id ? saved : view)),
          })),
      }),
    [desktopId],
  );

  const load = useCallback(async () => {
    if (!desktopId) {
      setState({ ...EMPTY, loaded: false, error: null });
      return null;
    }
    try {
      const outdated = writes.mark();
      const payload = await desktopsApi.views(desktopId);
      if (here.current !== desktopId) return null;
      // A response that is not the shape this expects is a bug somewhere, and
      // the right answer to it is an empty desktop rather than a dashboard that
      // will not render at all.
      const next = {
        views: Array.isArray(payload?.views) ? payload.views : [],
        layout: payload?.layout?.arrangement ? payload.layout : EMPTY.layout,
      };
      if (!outdated(ARRANGEMENT)) revision.current = next.layout.revision;
      setState((previous) => ({ ...takeIn(previous, next, outdated), loaded: true, error: null }));
      return next;
    } catch (error) {
      setState((previous) => ({ ...previous, loaded: true, error }));
      return null;
    }
  }, [desktopId, writes]);

  // Where this screen last went: a window's id, null for the desk, undefined
  // before either. The saved selection belongs to every screen looking at this
  // desktop. A phone draws one window at a time, so it needs to know its own.
  const [went, setWent] = useState(undefined);

  useEffect(() => {
    setState({ ...EMPTY, loaded: false, error: null });
    setWent(undefined);
    load();
  }, [load]);

  // Anything still waiting to be written has to be before this hook goes away,
  // or the last thing the user did to a window is lost. The same goes for the
  // page, which can be closed or reloaded and does not wait for an answer.
  const flush = useCallback(() => writes.flush(), [writes]);

  useEffect(() => () => void flush(), [flush]);

  useEffect(() => {
    window.addEventListener('pagehide', writes.leave);
    return () => window.removeEventListener('pagehide', writes.leave);
  }, [writes]);

  /** Change a window locally now, and tell the server shortly. */
  const patchView = useCallback(
    (viewId, patch, { immediate = false } = {}) => {
      // A window comes forward at the press, not when the server has written it
      // down.
      setState((previous) => ({ ...previous, views: withChange(previous.views, viewId, patch) }));
      writes.add(viewId, patch, { immediate });
    },
    [writes],
  );

  // Something can be pressed before it is known which desktop this is, and on a
  // busy computer that takes a while. What was asked for is kept, as state for
  // the same reason `windowMotion` is below, and opened once there is somewhere
  // to open it.
  const [early, setEarly] = useState([]);

  const open = useCallback(
    async (request) => {
      if (!desktopId) {
        return new Promise((resolve, reject) => {
          setEarly((asks) => [...asks, { request, resolve, reject }]);
        });
      }
      // The click inside an app can queue a raise for its own window just
      // before it opens another. Write that raise first so the opener never
      // jumps back in front of the window it just opened.
      await flush();
      const view = await desktopsApi.openView(desktopId, request);
      await load();
      setWent(view?.id);
      return view;
    },
    [desktopId, flush, load],
  );

  useEffect(() => {
    if (!early.length || !(desktopId || unavailable)) return;
    setEarly((asks) => asks.filter((ask) => !early.includes(ask)));
    for (const { request, resolve, reject } of early) {
      if (desktopId) open(request).then(resolve, reject);
      else reject(unavailable);
    }
  }, [desktopId, early, open, unavailable]);

  const select = useCallback(
    async (viewId) => {
      setWent(viewId);
      setState((previous) => ({
        ...previous,
        layout: { ...previous.layout, selectedView: viewId },
      }));
      // Whoever asked for a window before the desktop was known selects it from
      // there. Opening it has already told the server.
      if (!desktopId) return;
      // Selection only persists the focus already shown above. Its layout
      // snapshot may predate a later click, close, or desktop switch.
      await writes.inTurn(SELECTION, () => desktopsApi.selectView(desktopId, viewId));
    },
    [desktopId, writes],
  );

  /** Arrange the windows another way now, and tell the server. */
  const saveLayout = useCallback(
    async (patch) => {
      setState((previous) => ({ ...previous, layout: { ...previous.layout, ...patch } }));
      const { answer, latest } = await writes.inTurn(ARRANGEMENT, async () => {
        try {
          const layout = await desktopsApi.saveLayout(desktopId, revision.current, patch);
          if (here.current === desktopId) revision.current = layout.revision;
          return { layout };
        } catch (error) {
          return { error };
        }
      });
      const { layout, error } = answer;
      if (layout) {
        // Which window is in front is not this answer's to say: somebody can
        // have pressed another one while it was on its way.
        if (latest && here.current === desktopId) {
          setState((previous) => ({
            ...previous,
            layout: { ...layout, selectedView: previous.layout.selectedView },
          }));
        }
        return { ok: true, layout };
      }
      // What is on this screen is not what is stored. When somebody else
      // arranged this desktop in the meantime, theirs is the one that counts,
      // so it replaces the draft rather than being overwritten by it.
      const fresh = await load();
      if (error.status === 409) {
        return { ok: false, conflict: true, layout: fresh?.layout || null };
      }
      return { ok: false, message: error.message || 'Could not save the layout.' };
    },
    [desktopId, load, writes],
  );

  const close = useCallback(
    async (viewId) => {
      const vacated = vacatePatch(state.layout, viewId);
      // The window goes at the press. A busy computer can need seconds to
      // answer, and a window still standing there reads as a missed press.
      setState((previous) => {
        const views = previous.views.filter((view) => view.id !== viewId);
        const next = stackOrder(views).pop()?.id;
        return { ...previous, views, layout: withoutView(previous.layout, viewId, next) };
      });
      const closed = await writes.close(viewId, () => desktopsApi.closeView(desktopId, viewId));
      // Said before the reload so the empty slot is what comes back, rather
      // than a split that briefly looks like it lost a pane.
      if (closed && vacated) await saveLayout({ arrangement: 'split', ...vacated });
      // Also what puts the window back if the server never heard about it.
      await load();
    },
    [desktopId, load, saveLayout, state.layout, writes],
  );

  const area = useRef({ width: 0, height: 0 });
  const setArea = useCallback((next) => {
    area.current = next;
  }, []);

  // ---- putting a window away, and bringing it back
  //
  // Both the rail and the window's own button mean this, and both want the
  // motion that goes with it — but the motion needs the work area and the rail
  // icon's place on screen, which only the host that draws the windows has
  // measured. So the ask is *state* rather than a call or an event: the rail
  // records that somebody asked, and the host performs it when it next renders.
  // An event would be lost when the ask comes from another page, because the
  // host is not mounted yet at the moment of the click.
  const [windowMotion, setWindowMotion] = useState(null);

  /** Ask for this window to be put away, or brought back if it is away. */
  const asks = useRef(0);
  const toggleWindow = useCallback((viewId) => {
    // A number for each ask, so asking twice for the same window is two asks.
    // It is counted here and not from the ask before, which is gone once it has
    // been performed: starting again from one would make every second press
    // look like the one the host has just dealt with.
    asks.current += 1;
    setWindowMotion({ viewId, nonce: asks.current });
  }, []);

  /** The host reporting that it has performed the ask, so it is not repeated. */
  const clearWindowMotion = useCallback((nonce) => {
    setWindowMotion((previous) => (previous && previous.nonce === nonce ? null : previous));
  }, []);

  const minimize = useCallback(
    (view) => {
      // A pane whose member went away stays a pane. Collapsing the split here
      // would take the slot the person expects to restore into.
      const vacated = vacatePatch(state.layout, view.id);
      if (vacated) saveLayout({ arrangement: 'split', ...vacated });
      // The next one down is now in front, and says so.
      const next = stackOrder(state.views)
        .filter((entry) => entry.id !== view.id && !entry.window?.minimized)
        .pop();
      if (next && state.layout.selectedView === view.id) select(next.id);
      return patchView(view.id, minimizePatch(view, area.current), { immediate: true });
    },
    [patchView, saveLayout, select, state.layout, state.views],
  );

  const restore = useCallback(
    (view, size = null) => {
      // Back into its own slot if that slot is still free, and floating
      // otherwise — never evicting whatever took its place in the meantime.
      const slot = freeSlotFor(state.layout, view.id);
      if (slot) {
        patchView(view.id, { minimized: false, raise: true }, { immediate: true });
        return saveLayout(snapPatch(state.layout, view.id, slot));
      }
      // `size` is the app's declared default, used only if this window has no
      // remembered place at all — which is the case a window put away before
      // the screen changed can still land in.
      return patchView(view.id, restorePatch(view, area.current, size), { immediate: true });
    },
    [patchView, saveLayout, state.layout],
  );

  // ---- putting several away at once, and bringing them back
  //
  // "Show the desktop" minimizes everything on screen and later restores it.
  // One window at a time would mean one layout save per split member against
  // the same revision, and every save after the first would lose; these make
  // it one save each way.

  const minimizeMany = useCallback(
    async (viewIds) => {
      for (const id of viewIds) {
        const view = state.views.find((entry) => entry.id === id);
        if (view) patchView(id, minimizePatch(view, area.current), { immediate: true });
      }
      const vacated = vacateAllPatch(state.layout, viewIds);
      if (vacated) await saveLayout(vacated);
    },
    [patchView, saveLayout, state.layout, state.views],
  );

  const restoreMany = useCallback(
    async ({ viewIds, layout }) => {
      const arranged = layout ? saveLayout(layout) : null;
      // Back to front, which is the order they are written in, so the server
      // stacks them the way they were.
      for (const id of viewIds) {
        patchView(id, { minimized: false, raise: true }, { immediate: true });
      }
      await flush();
      await arranged;
      await load();
    },
    [flush, load, patchView, saveLayout],
  );

  // "Show the desktop" as one toggle: put away what is on screen, and the same
  // ask again brings back exactly that. What it put away is remembered per
  // desktop, so pressing it on another desktop never restores this one's.
  const [shown, setShown] = useState(null);
  const showDesktop = useCallback(() => {
    const snapshot = showDesktopSnapshot(state.layout, stackOrder(state.views));
    if (snapshot) {
      setShown({ desktopId, snapshot });
      return minimizeMany(snapshot.viewIds);
    }
    setShown(null);
    if (shown?.desktopId !== desktopId) return Promise.resolve();
    const restore = restoreFromSnapshot(shown.snapshot, stackOrder(state.views));
    return restore ? restoreMany(restore) : Promise.resolve();
  }, [desktopId, minimizeMany, restoreMany, shown, state.layout, state.views]);

  /** Whether "show the desktop" is holding windows it can bring back. */
  const desktopShown =
    shown?.desktopId === desktopId &&
    Boolean(restoreFromSnapshot(shown.snapshot, stackOrder(state.views)));

  // ---- a window in a layout cell
  //
  // A cell other than the two halves is an ordinary floating window at that
  // rectangle. For a window that is in a split or maximized, getting there means
  // leaving that arrangement first, which is one layout save, and then placing
  // the window, which is the same patch a drag would make.
  const place = useCallback(
    async (viewId, bounds) => {
      const arranged = isPlaced(viewId, state.layout)
        ? saveLayout({
            arrangement: 'floating',
            maximizedView: null,
            primaryView: null,
            secondaryView: null,
          })
        : null;
      patchView(viewId, { bounds, minimized: false, raise: true }, { immediate: true });
      await arranged;
    },
    [patchView, saveLayout, state.layout],
  );

  // ---- split placement
  //
  // Every one of these is a layout change and nothing else. No view is closed,
  // reopened, serialized or recreated to move between panes: a window keeps its
  // session wherever it is drawn, which is the whole reason the arrangement and
  // the view are separate records.

  const snap = useCallback(
    (viewId, side) => {
      const patch = snapPatch(state.layout, viewId, side);
      if (!patch) return Promise.resolve({ ok: true });
      // A window cannot be both in a pane and minimized. Snapping is an
      // explicit request to see it, so it comes back if it was away.
      patchView(viewId, { minimized: false, raise: true }, { immediate: true });
      return saveLayout(patch);
    },
    [patchView, saveLayout, state.layout],
  );

  const swapPanes = useCallback(() => {
    const patch = swapPatch(state.layout);
    return patch ? saveLayout(patch) : Promise.resolve({ ok: true });
  }, [saveLayout, state.layout]);

  const exitSplit = useCallback(() => saveLayout(exitPatch()), [saveLayout]);

  const setDivider = useCallback(
    (ratio) => saveLayout({ arrangement: 'split', dividerRatio: ratio }),
    [saveLayout],
  );

  // Belt and braces. The window's own control is not drawn for an app that
  // declared `maximizable: false`, and this refuses anyway: a keyboard, a
  // double-click, a context menu or a later caller must not be able to reach a
  // state the app said it cannot be in. `maximizePatch` is where that decision
  // is written down, so it can be checked without a browser.
  const maximize = useCallback(
    (view, options) => {
      const patch = maximizePatch(state.layout, view.id, options);
      if (!patch) return Promise.resolve({ ok: true, refused: true });
      return saveLayout(patch);
    },
    [saveLayout, state.layout],
  );

  const ordered = useMemo(() => stackOrder(state.views), [state.views]);

  return {
    ...state,
    // Which workspace all of this belongs to. Carried so a consumer never has
    // to be told separately and get it wrong.
    desktopId,
    ordered,
    refresh: load,
    went,
    goTo: setWent,
    open,
    close,
    select,
    patchView,
    writeNow: writes.writeNow,
    minimize,
    restore,
    minimizeMany,
    restoreMany,
    showDesktop,
    desktopShown,
    place,
    maximize,
    snap,
    swapPanes,
    exitSplit,
    setDivider,
    saveLayout,
    setArea,
    flush,
    windowMotion,
    toggleWindow,
    clearWindowMotion,
  };
}
