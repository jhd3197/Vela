// The windows open on a desktop, drawn over the desk.
//
// It measures the space it has rather than assuming it, so the rail's width,
// the status strip's height and the safe-area insets can all move without the
// stored geometry changing meaning. Where each window goes is
// `window-state.js`'s answer; this renders it and turns gestures back into
// patches.
//
// Minimize, maximize and close are three different things here, and stay three
// different things all the way down: minimize is presentation, maximize is the
// arrangement, and close is the only one that ends a view.
//
// A maximized window takes the top bar's place too (`shell/stage.js`), so there
// is one bar over it and not two. On a phone every window is like that, there
// is one at a time, and it is only ever one that phone went to.
import { useCallback, useEffect, useRef, useState } from 'react';
import { toneStyle } from '../appTint.js';
import AppIcon from '../components/AppIcon.jsx';
import { useSettingsPopup } from '../components/SettingsProvider.jsx';
import Settings from '../pages/Settings.jsx';
import { hostSurfaceName } from '../shell/focus.js';
import { useFillStage } from '../shell/stage.js';
import { useApps } from '../store.jsx';
import AgentWindow from './AgentWindow.jsx';
import AppWindow from './AppWindow.jsx';
import EmptyPane from './EmptyPane.jsx';
import SplitDivider from './SplitDivider.jsx';
import SurfaceWindow from './SurfaceWindow.jsx';
import WindowFrame from './WindowFrame.jsx';
import GenieOverlay from './motion/GenieOverlay.jsx';
import useWindowMotion from './motion/useWindowMotion.js';
import useFrameFocus from './useFrameFocus.js';
import usePhoneWindow from './usePhoneWindow.js';
import { viewColor, viewTile } from './view-tile.js';
import WindowSwitcher from './WindowSwitcher.jsx';
import { useAppsOverlay } from './apps-overlay-context.js';
import { chosenWindow, openSwitcher, stepSwitcher, verticalCommand } from './window-commands.js';
import SnapLayoutPicker from './SnapLayoutPicker.jsx';
import { cellBounds, cellById, snapZone, zoneBounds } from './layouts.js';
import { comboLabel, isEditable, matches } from '../shell/keys.js';
import { anchorFor } from './motion/anchors.js';
import { fallbackStyle } from './motion/genie-fallback.js';
import { panes } from './snap.js';
import {
  SPLIT_MIN_WIDTH,
  isPlaced,
  isUncovered,
  maximizedBounds,
  placeView,
  restorePatch,
  splitBounds,
  stackLayers,
  workArea,
} from './window-state.js';
import { useConfirm } from '../hooks/useConfirm.js';

/** What a window is when nothing said otherwise. Mirrors `DEFAULT_WINDOW`
 *  in `vela/manifest.py`, which is what the engine fills in for every app. */
const DEFAULT_WINDOW = { resizable: true, maximizable: true };

// Vela's own screens, when they open as windows. Settings asks for the size a
// settings window has on a desktop OS: room for the list and a section beside
// it, clamped like any other to the screen in front of somebody.
const HOST_WINDOWS = {
  settings: { ...DEFAULT_WINDOW, defaultSize: { width: 980, height: 680 } },
};

/**
 * How this view's window behaves, from the app that owns it.
 *
 * A view that is not an app — the agent window, a host surface, a site — has
 * no manifest to ask, and neither has an app whose summary has not arrived
 * yet, so both get the ordinary window. Falling back to "no options" rather
 * than to "fixed" matters: a summary that is still loading must not briefly
 * take a window's grips away.
 */
function windowOptionsFor(view, apps) {
  if (view.kind === 'host') return HOST_WINDOWS[view.surface] || DEFAULT_WINDOW;
  if (view.kind !== 'app') return DEFAULT_WINDOW;
  return apps?.find((app) => app.id === view.appId)?.view?.window || DEFAULT_WINDOW;
}

/** What to call a view that has not been given a title. */
function labelFor(view, apps) {
  if (view.title) return view.title;
  if (view.kind === 'app') {
    return apps?.find((app) => app.id === view.appId)?.name || 'App';
  }
  if (view.kind === 'surface') return 'Surface';
  if (view.kind === 'host') return hostSurfaceName(view.surface);
  if (view.kind === 'agent') return 'Agent';
  if (view.kind === 'web') {
    try {
      return new URL(view.url).hostname;
    } catch {
      return 'Web';
    }
  }
  return 'Agent';
}

/** The mark a window carries in its bar: the app's, or Vela's own tool's. */
function iconFor(view, apps, name, size = 20) {
  const tile = viewTile(view, apps, name);
  return tile ? <AppIcon app={tile} size={size} /> : null;
}

export default function DesktopViewHost({ views, desktop }) {
  const { apps } = useApps();
  const { sectionRequest } = useSettingsPopup() || {};
  const host = useRef(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  // A window being dragged is drawn from this rather than from the server copy,
  // so the pointer is followed at the refresh rate and the write happens once.
  const [dragging, setDragging] = useState(null);
  // Unsaved work lives inside the app's frame; the app tells the host about it
  // and the host is what asks before closing.
  const [dirty, setDirty] = useState({});
  // A cold launch's wait belongs to the window's chrome: the app inside says
  // it is still starting and the frame draws the hairline and the label.
  const [busy, setBusy] = useState({});
  // The tabs each app handed over for its window's bar.
  const [tabs, setTabs] = useState({});
  const confirm = useConfirm();
  const { phone, shown: phoneShows } = usePhoneWindow();
  // Which half a drag is currently offering, and the divider position being
  // previewed. Both are local: the person is still deciding.
  const [snapping, setSnapping] = useState(null);
  const [ratioPreview, setRatioPreview] = useState(null);
  const frames = useRef(new Map());
  // Every window that has been drawn, with where it last was. It stays in the
  // page until it is closed: putting it away, or another one covering the desk,
  // is presentation, and must not end what somebody typed into it.
  const kept = useRef(new Map());
  // How the content of a window reports back, one set per window that never
  // changes: an effect in there runs again whenever the callback it calls does.
  const reports = useRef(new Map());
  // Presentation only. None of this touches an app's process, its session or an
  // agent's task: a minimized remote view is a view the owner is not looking
  // at, and the page it was showing is still open, still observed and still
  // being worked in.
  const motion = useWindowMotion({ desktopId: views.desktopId, desktop, area });

  useEffect(() => {
    const element = host.current;
    if (!element) return undefined;
    const measure = () => {
      // Closing the last window can detach the host before a queued resize runs.
      if (host.current !== element) return;
      const next = workArea(element.getBoundingClientRect());
      setArea(next);
      views.setArea(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [views]);

  const frameFor = useCallback((viewId) => {
    if (!frames.current.has(viewId)) frames.current.set(viewId, { current: null });
    return frames.current.get(viewId);
  }, []);

  const reportsFor = (viewId) => {
    if (!reports.current.has(viewId)) {
      const into = (update) => (value) =>
        update((previous) =>
          previous[viewId] === value ? previous : { ...previous, [viewId]: value },
        );
      reports.current.set(viewId, {
        onDirty: into(setDirty),
        onDisconnect: () => into(setDirty)(null),
        onBusy: into(setBusy),
        onTabs: into(setTabs),
        onLeaveBar: () => frames.current.get(viewId)?.current?.focus(),
      });
    }
    return reports.current.get(viewId);
  };

  const onMove = useCallback(
    (viewId) =>
      (bounds, options = {}) => {
        if (bounds) {
          setDragging({ id: viewId, bounds });
          views.patchView(viewId, { bounds });
        }
        if (options.commit) {
          setDragging(null);
          views.writeNow(viewId);
        }
      },
    [views],
  );

  // Where the pointer is during a title-bar drag, turned into an offer: a half
  // at a side edge, the whole desk at the top, a quarter in a corner. Dropping
  // while an offer is showing takes it; dropping anywhere else leaves the
  // window exactly where the drag put it.
  const onDragPoint = useCallback(
    (viewId) =>
      (point, options = {}) => {
        if (point) {
          const view = views.ordered.find((entry) => entry.id === viewId);
          const allowed = view ? windowOptionsFor(view, apps) : DEFAULT_WINDOW;
          let zone = allowed.resizable === false ? null : snapZone(point, area);
          // The top means maximize, and an app that cannot be maximized is not
          // offered it.
          if (zone === 'top' && allowed.maximizable === false) zone = null;
          setSnapping({ id: viewId, side: zone });
          return;
        }
        const offered = snapping?.id === viewId ? snapping.side : null;
        setSnapping(null);
        if (!offered || !options.drop) return;
        const view = views.ordered.find((entry) => entry.id === viewId);
        if (offered === 'left' || offered === 'right') views.snap(viewId, offered);
        else if (offered === 'top') {
          if (view) views.maximize(view, { maximizable: true });
        } else views.place(viewId, cellBounds(cellById(offered), area));
      },
    [apps, area, snapping, views],
  );

  // Put a window away, or bring it back, with the warp where one is possible.
  // The layout change happens first and unconditionally — somebody asked for
  // the window to be minimized, so it is minimized — and the picture follows.
  const putAway = useCallback(
    (view) => {
      const minimized = Boolean(view.window?.minimized);
      // Where the window is, or where it is about to be. A minimized window is
      // not placed anywhere at all — that is what minimized means — so asking
      // the arrangement for it would answer "nowhere", and a motion out of
      // nowhere is no motion. What it is coming back to is the same rectangle
      // the restore itself will use.
      const size = windowOptionsFor(view, apps).defaultSize || null;
      const bounds = minimized
        ? restorePatch(view, area, size).bounds
        : placeView(view, {
            layout: views.layout,
            area,
            size,
            uncovered: isUncovered(view, views.ordered, views.layout),
          });
      motion.animate(view, minimized ? 'expand' : 'collapse', {
        icon: anchorFor(view.id, host.current),
        bounds,
        apply: () => (minimized ? views.restore(view, size) : views.minimize(view)),
      });
    },
    [apps, area, motion, views],
  );

  // Somebody asked for a window to be put away or brought back from somewhere
  // that cannot measure the screen — the rail, a shortcut, an app being opened
  // again. This is where it actually happens, because this is where the work
  // area and the rail icon's place are known.
  const asked = views.windowMotion;
  // What to do it with, read at the moment of doing it. Held in a ref because
  // both of these change identity on every render: depending on them would run
  // this effect again and again, and an ask performed twice is a window put
  // away and immediately brought back.
  const perform = useRef({ putAway, views });
  perform.current = { putAway, views };
  const handled = useRef(0);
  useEffect(() => {
    // Nothing can be aimed at a screen that has not been measured yet, so an
    // ask that arrives with a page — from the rail, on another route — waits
    // for the first measurement rather than being dropped.
    if (!asked || !area.width || handled.current === asked.nonce) return;
    handled.current = asked.nonce;
    const current = perform.current;
    const view = current.views.ordered.find((entry) => entry.id === asked.viewId);
    // A window that has been closed since the ask is not an error; it is just
    // nothing to do. Clearing it either way keeps a stale ask from sitting
    // there and firing at the next window to take that id's place.
    if (view) current.putAway(view);
    current.views.clearWindowMotion(asked.nonce);
  }, [asked, area.width]);

  // Bringing a window forward, from its chrome or from inside the app it runs.
  const focusView = useCallback(
    (viewId) => {
      if (views.layout.selectedView !== viewId) views.select(viewId);
      views.patchView(viewId, { raise: true });
    },
    [views],
  );
  useFrameFocus(host, focusView);

  // ---- the keyboard
  //
  // Window shortcuts act on the selected window, the one the top bar names.
  // They are answered here because this is where the work area, the app's
  // window options and the unsaved-work question all are; `shell/keys.js` says
  // which keys they are.
  const { appsOpen } = useAppsOverlay() || {};
  // The switcher while Alt is held: which windows, and which one is chosen.
  const [switcher, setSwitcher] = useState(null);
  // The layout picker, for one window at a time: where it opens, and whether
  // it came from a key (so it takes focus) or from resting on maximize.
  const [picker, setPicker] = useState(null);
  const pickerTimers = useRef({ open: 0, close: 0 });
  const pickerNow = useRef(null);
  pickerNow.current = picker;

  const bringBack = useCallback(
    (viewId) => {
      const view = views.ordered.find((entry) => entry.id === viewId);
      if (!view) return;
      if (view.window?.minimized) {
        putAway(view);
        views.select(viewId);
      } else {
        focusView(viewId);
      }
    },
    [focusView, putAway, views],
  );

  // ---- the layout picker
  //
  // Resting on maximize opens it after a moment, so passing over the button
  // on the way somewhere else does not; leaving both the button and the picker
  // closes it a moment later, so the pointer can cross the gap between them.
  const clearPickerTimers = () => {
    clearTimeout(pickerTimers.current.open);
    clearTimeout(pickerTimers.current.close);
  };
  useEffect(() => clearPickerTimers, []);

  const openPicker = useCallback((viewId, anchor, { keyboard: fromKey = false } = {}) => {
    clearPickerTimers();
    setPicker({ viewId, x: anchor.x, y: anchor.y, focus: fromKey });
  }, []);

  const closePicker = useCallback((options = {}) => {
    clearPickerTimers();
    const current = pickerNow.current;
    setPicker(null);
    if (current && options.restoreFocus) {
      // Back to the window's own bar, so focus is not left on nothing.
      const frame = host.current?.querySelector(`[data-view-id="${current.viewId}"]`);
      const back =
        frame?.querySelector('.window-control[aria-pressed]') ||
        frame?.querySelector('.window-controls button');
      back?.focus({ preventScroll: true });
    }
  }, []);

  const hoverMaximize = (viewId) => (rect) => {
    clearPickerTimers();
    if (!rect) {
      pickerTimers.current.close = setTimeout(() => setPicker(null), 300);
      return;
    }
    if (picker?.viewId === viewId) return;
    pickerTimers.current.open = setTimeout(
      () => openPicker(viewId, { x: rect.left + rect.width / 2, y: rect.bottom + 6 }),
      450,
    );
  };

  const pickCell = useCallback(
    (viewId, cell) => {
      setPicker(null);
      if (cell.pane) views.snap(viewId, cell.pane);
      else views.place(viewId, cellBounds(cell, area));
    },
    [area, views],
  );

  /** The picker for a window, opened at its title bar, for a key or a menu. */
  const pickerAtBar = useCallback(
    (viewId) => {
      const frame = host.current?.querySelector(`[data-view-id="${viewId}"]`);
      const button =
        frame?.querySelector('.window-control[aria-pressed]') ||
        frame?.querySelector('.window-bar');
      const box = button?.getBoundingClientRect();
      if (box)
        openPicker(viewId, { x: box.left + box.width / 2, y: box.bottom + 6 }, { keyboard: true });
    },
    [openPicker],
  );

  // Read at the moment a key is pressed, so the listeners below are attached
  // once rather than on every render.
  const keyboard = useRef(null);
  keyboard.current = {
    views,
    apps,
    area,
    appsOpen,
    switcher,
    bringBack,
    putAway,
    requestClose: null,
    pickerAtBar,
  };

  useEffect(() => {
    const selectedView = () => {
      const { views: current } = keyboard.current;
      const id = current.layout.selectedView;
      const view = current.ordered.find((entry) => entry.id === id);
      return view && !view.window?.minimized ? view : null;
    };

    const onKeyDown = (event) => {
      const now = keyboard.current;
      if (event.defaultPrevented || now.appsOpen || !now.area.width) return;
      // The switcher owns these keys while it is up.
      if (now.switcher) {
        if (event.key === 'Escape') {
          event.preventDefault();
          setSwitcher(null);
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          const chosen = chosenWindow(now.switcher);
          setSwitcher(null);
          if (chosen) now.bringBack(chosen);
          return;
        }
      }
      if (isEditable(event.target)) return;
      // A dialog is in front of the desk; its keys are its own.
      if (document.querySelector('dialog[open]')) return;

      if (matches(event, 'switch-window') || matches(event, 'switch-window-back')) {
        event.preventDefault();
        const direction = matches(event, 'switch-window') ? 1 : -1;
        setSwitcher((current) =>
          current
            ? stepSwitcher(current, direction)
            : openSwitcher(now.views.ordered, direction, now.views.layout.selectedView),
        );
        return;
      }
      if (matches(event, 'show-desktop')) {
        event.preventDefault();
        now.views.showDesktop();
        return;
      }

      const view = selectedView();
      if (!view) return;
      const options = windowOptionsFor(view, now.apps);
      const maximizable = options.maximizable !== false;
      if (matches(event, 'maximize') || matches(event, 'minimize')) {
        event.preventDefault();
        const direction = matches(event, 'maximize') ? 1 : -1;
        const command = verticalCommand(now.views.layout, view.id, direction, { maximizable });
        if (command === 'minimize') now.putAway(view);
        else if (command) now.views.maximize(view, { maximizable });
        return;
      }
      if (matches(event, 'snap-left') || matches(event, 'snap-right')) {
        event.preventDefault();
        if (options.resizable === false) return;
        now.views.snap(view.id, matches(event, 'snap-left') ? 'left' : 'right');
        return;
      }
      if (matches(event, 'snap-layouts')) {
        event.preventDefault();
        if (options.resizable !== false) now.pickerAtBar(view.id);
        return;
      }
      if (matches(event, 'close-window')) {
        event.preventDefault();
        now.requestClose?.(view);
      }
    };

    // Letting go of Alt is the choice, the way it is with Alt+Tab.
    const onKeyUp = (event) => {
      if (event.key !== 'Alt') return;
      const current = keyboard.current.switcher;
      if (!current) return;
      setSwitcher(null);
      const chosen = chosenWindow(current);
      if (chosen) keyboard.current.bringBack(chosen);
    };

    // Leaving the page with Alt still down (Alt+Tab to another program) never
    // delivers the keyup, so a switcher left open is put away instead.
    const onBlur = () => setSwitcher(null);

    addEventListener('keydown', onKeyDown);
    addEventListener('keyup', onKeyUp);
    addEventListener('blur', onBlur);
    return () => {
      removeEventListener('keydown', onKeyDown);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('blur', onBlur);
    };
  }, []);

  const requestClose = useCallback(
    async (view) => {
      // Close is the only one of the three controls that ends anything, so it
      // is the only one that asks.
      if (!dirty[view.id]?.dirty) {
        views.close(view.id);
        return;
      }
      const sure = await confirm({
        title: `Close ${labelFor(view, apps)}?`,
        message: 'It has unsaved work. Closing the window ends its session.',
        confirmText: 'Close anyway',
        cancelText: 'Keep it open',
      });
      if (sure) views.close(view.id);
    },
    [apps, confirm, dirty, views],
  );

  keyboard.current.requestClose = requestClose;

  // A phone's one window is the whole stage, whatever arrangement the desktop
  // was left in on a bigger screen.
  const layout = phone
    ? {
        ...views.layout,
        arrangement: 'maximized',
        maximizedView: phoneShows?.id || null,
        selectedView: phoneShows?.id || null,
      }
    : views.layout;
  // The window with the stage to itself, once it has arrived: while it is still
  // on its way there the top bar is still the one on screen.
  const filling =
    layout.arrangement === 'maximized' &&
    area.width > 0 &&
    views.ordered.some(
      (view) =>
        view.id === layout.maximizedView &&
        (phone || !view.window?.minimized) &&
        motion.animatingViewId !== view.id &&
        motion.fallback?.viewId !== view.id,
    );
  useFillStage(filling ? 'window' : null);

  if (!views.loaded || !views.ordered.length) return null;

  // A split that is too narrow to show as two is still a split. It is drawn as
  // one pane at a time; the divider, the empty slots and the snap preview all
  // belong to the wide presentation and are not drawn here.
  const split = layout.arrangement === 'split';
  const wideEnough = area.width >= SPLIT_MIN_WIDTH;
  const ratio = ratioPreview ?? layout.dividerRatio ?? 0.5;
  const drawn = ratioPreview === null ? layout : { ...layout, dividerRatio: ratio };
  const travelling = motion.fallback;
  // In a stable order, each carrying the depth its stack gives it. Drawing
  // them in stack order would mean raising a window moved its element, which
  // reloads the iframe inside it — see `stackLayers`.
  const open = new Set(views.ordered.map((view) => view.id));
  for (const id of kept.current.keys()) if (!open.has(id)) kept.current.delete(id);
  const framesToRender = stackLayers(views.ordered)
    .map(({ view, depth }) => {
      // A window with no picture of itself travels in person: the arrangement
      // has already put it away, so it is drawn where it was and moved by
      // transform. The frame inside it is never unmounted to do this.
      if (travelling?.viewId === view.id) {
        return { view, depth, bounds: travelling.bounds, travel: fallbackStyle(travelling) };
      }
      if (phone) {
        const bounds = view.id === phoneShows?.id ? maximizedBounds(area) : null;
        return { view, depth, bounds };
      }
      return {
        view,
        depth,
        bounds: placeView(view, {
          layout: drawn,
          area,
          size: windowOptionsFor(view, apps).defaultSize || null,
          uncovered: isUncovered(view, views.ordered, layout),
        }),
      };
    })
    .map((entry) => {
      const away = !entry.bounds || motion.animatingViewId === entry.view.id;
      if (!away) kept.current.set(entry.view.id, entry.bounds);
      return { ...entry, away, bounds: entry.bounds || kept.current.get(entry.view.id) || null };
    })
    // A surface keeps its mode, its nested windows and the producer's refresh
    // clock from the start, so it is here before it is first drawn.
    .filter(({ view, away }) => !away || kept.current.has(view.id) || view.kind === 'surface');
  const openElsewhere = views.ordered
    .filter((view) => !view.window?.minimized)
    .map((view) => ({ id: view.id, label: labelFor(view, apps) }));

  const menuFor = (view) => {
    const options = windowOptionsFor(view, apps);
    const maximized = layout.arrangement === 'maximized' && layout.maximizedView === view.id;
    // The three controls again, with the keys that do the same: a menu is where
    // a keyboard shortcut gets learnt.
    const items = [
      {
        label: 'Minimize',
        shortcut: comboLabel('minimize'),
        onSelect: () => putAway(view),
      },
    ];
    if (options.maximizable !== false) {
      items.push({
        label: maximized ? 'Restore' : 'Maximize',
        shortcut: comboLabel(maximized ? 'minimize' : 'maximize'),
        onSelect: () => views.maximize(view, { maximizable: true }),
      });
    }
    // A pane is a size, not a place: taking half the screen means being resized
    // to half the screen. An app that said its window is a fixed size is not
    // offered that, here or by dragging to an edge.
    if (options.resizable !== false) {
      items.push(
        { separator: true },
        {
          label: 'Snap layouts…',
          shortcut: comboLabel('snap-layouts'),
          onSelect: () => pickerAtBar(view.id),
        },
        {
          label:
            split && layout.primaryView === view.id ? 'Already on the left' : 'Move to the left',
          shortcut: comboLabel('snap-left'),
          disabled: split && layout.primaryView === view.id,
          onSelect: () => views.snap(view.id, 'left'),
        },
        {
          label:
            split && layout.secondaryView === view.id
              ? 'Already on the right'
              : 'Move to the right',
          shortcut: comboLabel('snap-right'),
          disabled: split && layout.secondaryView === view.id,
          onSelect: () => views.snap(view.id, 'right'),
        },
      );
    }
    if (split) {
      items.push(
        { separator: true },
        { label: 'Swap the two panes', onSelect: () => views.swapPanes() },
        { label: 'Even them up', onSelect: () => views.setDivider(0.5) },
        { label: 'Leave split view', onSelect: () => views.exitSplit() },
      );
    }
    items.push(
      { separator: true },
      {
        label: 'Close',
        shortcut: comboLabel('close-window'),
        danger: true,
        onSelect: () => requestClose(view),
      },
    );
    return items;
  };

  const switcherEntries = switcher
    ? switcher.ids
        .map((id) => views.ordered.find((view) => view.id === id))
        .filter(Boolean)
        .map((view) => {
          const label = labelFor(view, apps);
          return {
            id: view.id,
            label,
            icon: iconFor(view, apps, label, 40),
            minimized: Boolean(view.window?.minimized),
          };
        })
    : null;

  return (
    <div className="view-host" ref={host}>
      {framesToRender.map(({ view, depth, bounds, away, travel }) => {
        const held = dragging?.id === view.id ? dragging.bounds : bounds;
        const maximized =
          layout.arrangement === 'maximized' && layout.maximizedView === view.id && !travel;
        // A window in flight is placed by the motion, not by the pointer.
        const placed = isPlaced(view.id, layout) || Boolean(travel);
        const options = windowOptionsFor(view, apps);
        const name = labelFor(view, apps);
        const report = reportsFor(view.id);
        return (
          <WindowFrame
            key={view.id}
            title={name}
            icon={iconFor(view, apps, name)}
            tones={toneStyle(viewColor(view, apps))}
            tabs={tabs[view.id] || null}
            onLeaveBar={report.onLeaveBar}
            bounds={held}
            away={away}
            area={area}
            phone={phone}
            selected={layout.selectedView === view.id}
            maximized={maximized}
            depth={depth}
            placed={placed}
            resizable={options.resizable !== false}
            maximizable={options.maximizable !== false}
            travel={travel}
            status={view.available ? null : 'Needs reopening'}
            busy={Boolean(busy[view.id])}
            viewId={view.id}
            onSelect={() => focusView(view.id)}
            onMove={onMove(view.id)}
            onDragPoint={onDragPoint(view.id)}
            onMaximizeHover={options.resizable !== false ? hoverMaximize(view.id) : undefined}
            actions={menuFor(view)}
            // Leaving a window on a phone leaves it as it is everywhere else.
            onMinimize={() => (phone ? views.goTo(null) : putAway(view))}
            onMaximize={() => views.maximize(view, { maximizable: options.maximizable !== false })}
            onClose={() => requestClose(view)}
          >
            {view.kind === 'app' ? (
              <AppWindow
                view={view}
                frameRef={frameFor(view.id)}
                onDirty={report.onDirty}
                onDisconnect={report.onDisconnect}
                onBusy={report.onBusy}
                onTabs={report.onTabs}
              />
            ) : view.kind === 'host' && view.surface === 'settings' ? (
              // Owner chrome in a window, like the agent window below: the
              // dashboard's own Settings, not a page loaded into a frame.
              <Settings
                windowed
                sectionRequest={sectionRequest}
                onClose={() => requestClose(view)}
              />
            ) : view.kind === 'agent' ? (
              // Owner chrome in a window, not an app. Nothing in the agent's
              // browser can see this or reach what it calls.
              <AgentWindow desktopId={view.desktopId} />
            ) : view.kind === 'surface' ? (
              // A document the hub fetches through the owning app's connection
              // and draws itself. Nothing app-supplied executes in here.
              <SurfaceWindow view={view} desktopId={view.desktopId} hidden={away} />
            ) : (
              <div className="window-state" role="status">
                <p>This kind of window is not available yet.</p>
              </div>
            )}
          </WindowFrame>
        );
      })}

      {/* The divider is drawn over the gutter the panes already leave for it, so
          it never covers what is inside either one. */}
      {split && wideEnough && area.width > 0 && (
        <SplitDivider
          area={area}
          ratio={layout.dividerRatio ?? 0.5}
          onPreview={setRatioPreview}
          onCommit={(next) => {
            setRatioPreview(null);
            views.setDivider(next);
          }}
        />
      )}

      {split &&
        wideEnough &&
        panes(drawn)
          .filter((pane) => !pane.viewId)
          .map((pane) => (
            <EmptyPane
              key={pane.side}
              side={pane.side}
              bounds={splitBounds(area, ratio, pane.side === 'left' ? 'primary' : 'secondary')}
              openViews={openElsewhere.filter(
                (entry) => entry.id !== layout.primaryView && entry.id !== layout.secondaryView,
              )}
              apps={apps}
              onChoose={(viewId) => views.snap(viewId, pane.side)}
              onOpenApp={async (appId) => {
                const view = await views.open({ kind: 'app', appId });
                if (view?.id) views.snap(view.id, pane.side);
              }}
              onExit={() => views.exitSplit()}
            />
          ))}

      {/* What a drop would do, shown before it happens. Decorative and never in
          the way: it cannot be clicked and it holds no focus. */}
      {snapping?.side && (
        <div
          className="snap-preview"
          aria-hidden="true"
          style={(() => {
            const box = zoneBounds(snapping.side, area, { ratio: layout.dividerRatio ?? 0.5 });
            return {
              left: `${box.x}px`,
              top: `${box.y}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
            };
          })()}
        />
      )}

      {picker ? (
        <SnapLayoutPicker
          x={picker.x}
          y={picker.y}
          focus={picker.focus}
          title={labelFor(views.ordered.find((view) => view.id === picker.viewId) || {}, apps)}
          onPick={(cell) => pickCell(picker.viewId, cell)}
          onClose={closePicker}
          onPointerEnter={() => clearPickerTimers()}
          onPointerLeave={() => {
            if (picker.focus) return;
            pickerTimers.current.close = setTimeout(() => setPicker(null), 300);
          }}
        />
      ) : null}

      {switcherEntries?.length ? (
        <WindowSwitcher
          entries={switcherEntries}
          index={switcher.index}
          onChoose={(viewId) => {
            setSwitcher(null);
            bringBack(viewId);
          }}
        />
      ) : null}

      {/* Above the window it replaces and below everything the owner needs.
          Decoration: it takes no pointer input and is not in the accessibility
          tree, so every real control stays exactly as reachable as it was. */}
      <GenieOverlay
        run={motion.run}
        area={area}
        onDone={motion.settle}
        onProgress={motion.progressed}
      />
    </div>
  );
}
