// What is open on the selected desktop, and the things you can do to it.
//
// The server is the record; this is a copy of it that reacts quickly. Moving a
// window updates the copy first and writes afterwards, because a window that
// waited for a round trip before following the pointer is a window that feels
// broken. Anything that can fail meaningfully — opening, closing, saving a
// layout — reports its failure rather than pretending.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { desktopsApi } from './desktopsApi.js';
import { exitPatch, freeSlotFor, snapPatch, swapPatch, vacatePatch } from './snap.js';
import {
  isPlaced,
  maximizePatch,
  minimizePatch,
  restorePatch,
  stackOrder,
} from './window-state.js';
import { restoreFromSnapshot, showDesktopSnapshot, vacateAllPatch } from './window-commands.js';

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

export default function useDesktopViews(desktopId) {
  const [state, setState] = useState({ ...EMPTY, loaded: false, error: null });
  // A move writes on a trailing edge: dragging a window emits a patch per
  // frame, and every one of those becoming a request would be a request storm
  // for one gesture.
  const pending = useRef(new Map());
  const timers = useRef(new Map());

  const load = useCallback(async () => {
    if (!desktopId) {
      setState({ ...EMPTY, loaded: false, error: null });
      return null;
    }
    try {
      const payload = await desktopsApi.views(desktopId);
      // A response that is not the shape this expects is a bug somewhere, and
      // the right answer to it is an empty desktop rather than a dashboard that
      // will not render at all.
      const next = {
        views: Array.isArray(payload?.views) ? payload.views : [],
        layout: payload?.layout?.arrangement ? payload.layout : EMPTY.layout,
      };
      setState({ ...next, loaded: true, error: null });
      return next;
    } catch (error) {
      setState((previous) => ({ ...previous, loaded: true, error }));
      return null;
    }
  }, [desktopId]);

  // Where this screen last went: a window's id, null for the desk, undefined
  // before either. The saved selection belongs to every screen looking at this
  // desktop. A phone draws one window at a time, so it needs to know its own.
  const [went, setWent] = useState(undefined);

  useEffect(() => {
    setState({ ...EMPTY, loaded: false, error: null });
    setWent(undefined);
    load();
  }, [load]);

  // Any timer still holding a window's position has to fire before this hook
  // goes away, or the last thing the user did to it is lost.
  const flush = useCallback(async () => {
    const entries = [...pending.current.entries()];
    pending.current.clear();
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
    await Promise.all(
      entries.map(([viewId, patch]) =>
        desktopsApi.updateView(desktopId, viewId, patch).catch(() => null),
      ),
    );
  }, [desktopId]);

  useEffect(() => () => void flush(), [flush]);

  /** Change a window locally now, and tell the server shortly. */
  const patchView = useCallback(
    (viewId, patch, { immediate = false } = {}) => {
      setState((previous) => {
        // A window comes forward at the press, not when the server has written
        // it down. The place it is given is the one the server will: over
        // everything else on this desktop.
        const others = previous.views.filter((view) => view.id !== viewId);
        const over = Math.max(0, ...others.map((view) => view.window?.stack || 0));
        return {
          ...previous,
          views: previous.views.map((view) => {
            if (view.id !== viewId) return view;
            const window = { ...view.window, ...patch };
            if (patch.raise && !((window.stack || 0) > over)) window.stack = over + 1;
            return { ...view, window };
          }),
        };
      });
      const merged = { ...(pending.current.get(viewId) || {}), ...patch };
      pending.current.set(viewId, merged);
      clearTimeout(timers.current.get(viewId));
      const send = async () => {
        const body = pending.current.get(viewId);
        pending.current.delete(viewId);
        timers.current.delete(viewId);
        if (!body) return;
        const saved = await desktopsApi.updateView(desktopId, viewId, body).catch(() => null);
        // The server owns the stacking order, so a raise has to come back
        // rather than being guessed at locally.
        if (saved) {
          setState((previous) => ({
            ...previous,
            views: previous.views.map((view) => (view.id === saved.id ? saved : view)),
          }));
        }
      };
      if (immediate) send();
      else timers.current.set(viewId, setTimeout(send, 200));
    },
    [desktopId],
  );

  const open = useCallback(
    async (request) => {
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

  const select = useCallback(
    async (viewId) => {
      setWent(viewId);
      setState((previous) => ({
        ...previous,
        layout: { ...previous.layout, selectedView: viewId },
      }));
      // Selection only persists the focus already shown above. Its layout
      // snapshot may predate a later click, close, or desktop switch.
      await desktopsApi.selectView(desktopId, viewId).catch(() => null);
    },
    [desktopId],
  );

  const saveLayout = useCallback(
    async (patch) => {
      try {
        const layout = await desktopsApi.saveLayout(desktopId, state.layout.revision, patch);
        setState((previous) => ({ ...previous, layout }));
        return { ok: true, layout };
      } catch (error) {
        if (error.status === 409) {
          // Somebody else arranged this desktop. Their arrangement is the one
          // that is really stored, so it replaces the draft rather than being
          // overwritten by it.
          const fresh = await load();
          return { ok: false, conflict: true, layout: fresh?.layout || null };
        }
        return { ok: false, message: error.message || 'Could not save the layout.' };
      }
    },
    [desktopId, state.layout.revision, load],
  );

  const close = useCallback(
    async (viewId) => {
      const vacated = vacatePatch(state.layout, viewId);
      await desktopsApi.closeView(desktopId, viewId);
      // Said before the reload so the empty slot is what comes back, rather
      // than a split that briefly looks like it lost a pane.
      if (vacated) await saveLayout({ arrangement: 'split', ...vacated }).catch(() => null);
      await load();
    },
    [desktopId, load, saveLayout, state.layout],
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
      const coming = new Set(viewIds);
      setState((previous) => ({
        ...previous,
        views: previous.views.map((view) =>
          coming.has(view.id) ? { ...view, window: { ...view.window, minimized: false } } : view,
        ),
      }));
      // One after another, back to front, so the server stacks them in the
      // order they were in rather than in whatever order requests land.
      for (const id of viewIds) {
        await desktopsApi
          .updateView(desktopId, id, { minimized: false, raise: true })
          .catch(() => null);
      }
      if (layout) await saveLayout(layout);
      await load();
    },
    [desktopId, load, saveLayout],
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
      if (isPlaced(viewId, state.layout)) {
        await saveLayout({
          arrangement: 'floating',
          maximizedView: null,
          primaryView: null,
          secondaryView: null,
        });
      }
      patchView(viewId, { bounds, minimized: false, raise: true }, { immediate: true });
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
