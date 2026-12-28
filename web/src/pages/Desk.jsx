import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router-dom';
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  ArrowSquareOut,
  ArrowUUpLeft,
  Crop,
  Desktop,
  PaintBrush,
  Plus,
  SquaresFour,
  Trash,
} from '@phosphor-icons/react';
import { useApps } from '../store.jsx';
import WorkspacePage from '../components/WorkspacePage.jsx';
import Button from '../components/ui/Button.jsx';
import Dialog from '../components/ui/Dialog.jsx';
import ContextMenu from '../components/ui/ContextMenu.jsx';
import useSwipe from '../hooks/useSwipe.js';
import DeskGrid from '../desk/grid/DeskGrid.jsx';
import { ROW_GAP, ROW_HEIGHT } from '../desk/grid/size.js';
import { useAppSummaries } from '../desk/AppSummariesProvider.jsx';
import { DeskDataProvider } from '../desk/DeskDataProvider.jsx';
import WidgetLibrary from '../desk/WidgetLibrary.jsx';
import WidgetOptions from '../desk/WidgetOptions.jsx';
import { useSettingsPopup } from '../components/SettingsProvider.jsx';
import useDeskBoards from '../desk/useDeskBoards.js';
import { useDesktops } from '../desktops/DesktopsProvider.jsx';
import DesktopViewHost from '../desktops/DesktopViewHost.jsx';
import usePhoneWindow from '../desktops/usePhoneWindow.js';
import { openDesktopOverview } from '../desktops/DesktopOverview.jsx';
import { comboLabel } from '../shell/keys.js';
import useOpenApp from '../desktops/useOpenApp.js';
import { carriesApp } from '../desktops/app-reference.js';
import { firstWidget } from '../desk/addAppWidget.js';
import { useWallpaperBody } from '../desk/wallpaper.js';
import useWeather from '../desk/weather.js';
import DeskStatus from '../desk/DeskStatus.jsx';
import useEditingSession from '../desk/editing/useEditingSession.js';
import {
  appIdOfType,
  appWidgetTypeId,
  APP_WIDGET_SIZES,
  useWidgetTypes,
} from '../desk/registry.js';
import AppWidget from '../desk/widgets/AppWidget.jsx';
import { useConfirm } from '../hooks/useConfirm.js';
import {
  colsOf,
  isArranged,
  MAX_WIDGETS_PER_BOARD,
  widgetsOf,
  withoutArrangement,
  withWidgets,
} from '../desk/boards.js';
import { compact, findFreeSpot, nextWidgetId, pushDown } from '../desk/grid/layout.js';
import { api } from '../api.js';
import { useResource } from '../hooks/useResource.js';

// How long a finger has to rest on a widget to start arranging, and how far it
// may drift first. Both match the gesture the phone shell already uses: long
// enough not to fire while scrolling, short enough to feel deliberate.
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 8;

// The desk is what `/` is: the user's own apps and information over their own
// wallpaper, not a dashboard about the server. Widgets are host-rendered and
// only ever draw data Vela actually has; the wallpaper is a real image the
// user can replace, and the rail beside it is the same rail as everywhere else.
export default function Desk() {
  const { selectedId } = useDesktops();
  // Scope the draft, undo history and in-flight saves to one desktop.
  // A response from the previous board must never replace the current one.
  return <DesktopBoard key={selectedId} />;
}

function DesktopBoard() {
  const { apps, error: appsError, pinned, pushToast } = useApps();
  const openApp = useOpenApp();
  const navigate = useNavigate();
  const { phone, shown: phoneShows } = usePhoneWindow();
  // On a phone, a swipe up from the bottom edge opens the Launchpad.
  const swipeUp = useSwipe({ onUp: () => navigate('/apps', { state: { returnTo: '/' } }) });
  const boardKey = phone ? 'phone' : 'desktop';
  const types = useWidgetTypes(apps, AppWidget);
  const knownTypes = useMemo(() => apps && types.map((type) => type.id), [apps, types]);
  // Which workspace this is. Boards, wallpaper and the arrangement session all
  // hang off it, so switching desktops changes all three together.
  const { desktops, selectedId, appearance, appearanceLoaded, views, create } = useDesktops();
  const { boards, revision, loaded, save, reload } = useDeskBoards(knownTypes, selectedId);

  // How this desktop is dressed, plus the one desk setting that is global.
  // Both are changed in Settings › Appearance: the look through the desktops
  // provider, which this reads live, and the weather through the settings API,
  // which Settings announces so this can read it again.
  const loadSettings = useCallback((options) => api.getSettings(options), []);
  const { data: settings, refresh: refreshSettings } = useResource(loadSettings);
  useEffect(() => {
    const onChanged = () => refreshSettings();
    addEventListener('vela:desk-settings-changed', onChanged);
    return () => removeEventListener('vela:desk-settings-changed', onChanged);
  }, [refreshSettings]);
  const desk = useMemo(
    () => ({ ...appearance, weather: settings?.desk?.weather }),
    [appearance, settings],
  );

  // The wallpaper is the ground of the whole stage rather than of this page's
  // scroll box. It is claimed rather than written, so one page replacing another
  // for a moment cannot take the picture with it, and not before it is known
  // which picture this desktop has.
  useWallpaperBody(appearanceLoaded ? desk : null);

  const [edit, setEdit] = useState(false);
  const [selected, setSelected] = useState(null);
  const [library, setLibrary] = useState(false);
  const [options, setOptions] = useState(null);
  const { openSettings } = useSettingsPopup();
  const [announcement, setAnnouncement] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const confirm = useConfirm();
  // The wallpaper menu: right-click, long-press or the top-right ⋯. The buttons
  // that used to crowd the search field live here now, like a desktop's own
  // right-click menu.
  const [deskMenu, setDeskMenu] = useState(null);
  const [widgetMenu, setWidgetMenu] = useState(null);
  const [dropping, setDropping] = useState(false);
  const addButton = useRef(null);
  const deskMenuButton = useRef(null);
  // What scrolls. The windows beside it are placed on the stage and do not.
  const board = useRef(null);

  // Arrange mode edits a draft of both boards. The baseline is what the server
  // last confirmed, so Cancel is "put it back" and undo/redo work across the
  // whole session rather than per widget.
  const session = useEditingSession({ baseline: boards });
  const { reset, transaction, undo, redo, canUndo, canRedo, isDirty, draft } = session;

  // A reload, or a save from another tab, replaces the baseline. Doing that
  // while someone is arranging would pull the board out from under them, so it
  // only happens outside Arrange mode.
  const editRef = useRef(edit);
  editRef.current = edit;
  useEffect(() => {
    if (!editRef.current) reset(boards);
  }, [boards, reset]);

  // A desk nobody has arranged is laid out from what the apps have to show and
  // which of them are on the rail, so it is asked for again when that changes: an
  // app opened for the first time has its card when its window is closed.
  const { data: summaries } = useAppSummaries();
  const offer = useMemo(
    () =>
      summaries &&
      JSON.stringify([
        pinned,
        (summaries.widgets || [])
          .filter((entry) => entry.summary)
          .map((entry) => appWidgetTypeId(entry.appId, entry.id)),
      ]),
    [summaries, pinned],
  );
  const followed = useRef(null);
  const follows = loaded && !isArranged(boards, boardKey);
  useEffect(() => {
    if (!offer || followed.current === offer) return;
    const first = followed.current === null;
    followed.current = offer;
    if (!first && follows && !editRef.current) reload();
  }, [offer, follows, reload]);

  const shown = edit ? draft : boards;
  const cols = colsOf(shown, boardKey);
  const widgets = widgetsOf(shown, boardKey);

  // What every widget is told about the desk it is on: how it is dressed, which
  // board this is, and what else is on it, so the Today card does not repeat an
  // app that has a card of its own.
  // Weather rides on the desk context so the clock widget can show it without
  // fetching for itself; it asks for nothing while the switch is off.
  const weather = useWeather(desk?.weather?.enabled);
  const onBoard = widgets.map((widget) => widget.type).join(' ');
  const deskContext = useMemo(
    () => ({ desk, phone, weather, arranging: edit, shown: new Set(onBoard.split(' ')) }),
    [desk, phone, weather, edit, onBoard],
  );

  const setWidgets = useCallback(
    (next, options = {}) => transaction((current) => withWidgets(current, boardKey, next), options),
    [transaction, boardKey],
  );

  const dirtyRef = useRef(false);
  dirtyRef.current = edit && isDirty;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirtyRef.current && currentLocation.pathname !== nextLocation.pathname,
  );

  const leaveEdit = useCallback(() => {
    setEdit(false);
    setSelected(null);
    setAnnouncement('');
  }, []);

  const cancel = useCallback(() => {
    reset(boards);
    leaveEdit();
  }, [reset, boards, leaveEdit]);

  const done = useCallback(async () => {
    if (!isDirty) {
      leaveEdit();
      return true;
    }
    setSaving(true);
    const result = await save(draft);
    setSaving(false);
    if (result.ok) {
      // The saved draft is the new baseline. The reload effect cannot do this
      // for us: the boards it watches are replaced while edit mode is still on.
      reset(draft);
      leaveEdit();
      return true;
    }
    if (result.conflict) {
      if (result.boards) reset(result.boards);
      leaveEdit();
      pushToast('The desk changed elsewhere; reloaded.', 'error');
      return true;
    }
    pushToast(result.message, 'error');
    return false;
  }, [isDirty, save, draft, reset, leaveEdit, pushToast]);

  // Give the board being looked at back to Vela to lay out. Only this board
  // changes; the other one (phone or desktop) is untouched.
  const resetDesk = useCallback(async () => {
    const result = await save(withoutArrangement(boards, boardKey));
    if (!result.ok) pushToast(result.message || 'The desk changed elsewhere; reloaded.', 'error');
  }, [save, boards, boardKey, pushToast]);

  // The windows on this desktop, put away or brought back as one, and every
  // desktop at a glance. Offered only when there is something to do, so the
  // menu never lists a thing it cannot do.
  const windowItems = [];
  if (phone) {
    // A phone is on the desk or in one window. There is nothing to put away.
  } else if (views.ordered?.some((view) => !view.window?.minimized)) {
    windowItems.push({
      label: 'Show desktop',
      icon: Desktop,
      shortcut: comboLabel('show-desktop'),
      onSelect: () => views.showDesktop(),
    });
  } else if (views.desktopShown) {
    windowItems.push({
      label: 'Bring windows back',
      icon: Desktop,
      shortcut: comboLabel('show-desktop'),
      onSelect: () => views.showDesktop(),
    });
  }
  if (desktops.length > 1) {
    windowItems.push({
      label: 'All desktops',
      icon: SquaresFour,
      shortcut: comboLabel('desktop-overview'),
      onSelect: openDesktopOverview,
    });
  }
  // The top bar's switcher makes the first extra desktop on a wide screen. A
  // phone's bar has no room for it until there is something to switch between.
  if (phone && desktops.length === 1) {
    windowItems.push({ label: 'New desktop', icon: SquaresFour, onSelect: () => create() });
  }

  // The wallpaper menu, opened from the top-right ⋯ or a right-click / long
  // press on empty board. Reuses the shared ContextMenu.
  const deskMenuItems = [
    [
      { label: 'Add widget', icon: Plus, onSelect: () => setLibrary(true) },
      {
        label: 'Arrange desk',
        icon: Crop,
        disabled: !loaded || revision === null,
        onSelect: () => setEdit(true),
      },
      { label: 'Personalise', icon: PaintBrush, onSelect: () => openSettings('appearance') },
    ],
    windowItems,
    isArranged(boards, boardKey)
      ? [
          {
            label: 'Reset desk',
            icon: ArrowUUpLeft,
            onSelect: async () => {
              const sure = await confirm({
                title: 'Reset this desk?',
                message:
                  'Your arrangement is replaced by the one Vela makes from your apps. Your other ' +
                  'board is unchanged.',
                confirmText: 'Reset desk',
                variant: 'primary',
              });
              if (sure) await resetDesk();
            },
          },
        ]
      : [],
  ]
    .filter((group) => group.length)
    .flatMap((group, index) => (index ? [{ separator: true }, ...group] : group));
  const openDeskMenu = (x, y, opener) => {
    deskMenuButton.current = opener || null;
    setDeskMenu({ x, y });
  };

  // A widget's own right-click menu in view mode: open its app, resize it, or
  // remove it. Resize and remove save straight away, since view mode has no
  // Done button.
  const saveBoardNow = async (nextWidgets) => {
    const result = await save(withWidgets(boards, boardKey, nextWidgets));
    if (!result.ok) pushToast(result.message || 'The desk changed elsewhere; reloaded.', 'error');
  };
  const resizeWidget = (target, size) => {
    const [w, h] = APP_WIDGET_SIZES[size];
    const current = widgetsOf(boards, boardKey);
    saveBoardNow(
      compact(
        current.map((entry) =>
          entry.i === target.i ? { ...entry, w: Math.min(w, cols), h } : entry,
        ),
      ),
    );
  };
  const removeWidget = (target) =>
    saveBoardNow(compact(widgetsOf(boards, boardKey).filter((entry) => entry.i !== target.i)));

  const widgetMenuItems = (() => {
    if (!widgetMenu) return [];
    const target = widgetMenu.widget;
    const appId = appIdOfType(target.type);
    const items = [];
    if (appId)
      items.push({
        label: 'Open app',
        icon: ArrowSquareOut,
        onSelect: () => openApp(appId, { returnTo: '/' }),
      });
    items.push({ label: 'Small', icon: Crop, onSelect: () => resizeWidget(target, 's') });
    items.push({ label: 'Medium', icon: Crop, onSelect: () => resizeWidget(target, 'm') });
    items.push({ label: 'Large', icon: Crop, onSelect: () => resizeWidget(target, 'l') });
    items.push({ separator: true });
    items.push({
      label: 'Remove',
      icon: Trash,
      danger: true,
      onSelect: () => removeWidget(target),
    });
    return items;
  })();

  // --------------------------------------------------------------- editing

  const addWidget = (type) => {
    const width = Math.min(type.w, cols);
    if (widgets.length >= MAX_WIDGETS_PER_BOARD) {
      pushToast('This board is full.', 'error');
      return;
    }
    const spot = findFreeSpot(widgets, width, type.h, cols);
    const placed = {
      i: nextWidgetId(widgets),
      type: type.id,
      ...spot,
      w: width,
      h: type.h,
      cfg: { ...(type.defaultCfg || {}) },
    };
    setWidgets(compact([...widgets, placed]));
    setLibrary(false);
    setEdit(true);
    setSelected(placed.i);
    setAnnouncement(`${type.name} added.`);
  };

  // An app tile dragged onto the board. The drop cell is a request rather than
  // an instruction: the widget goes there if it fits and is pushed to the
  // nearest free space if it does not, which is what the keyboard and pointer
  // paths already do. Dropping opens Arrange mode, because a widget that
  // appeared under the cursor should be movable without hunting for a menu.
  const dropApp = (appId, at) => {
    const app = (apps || []).find((item) => item.id === appId);
    if (!app) return;
    if (widgets.length >= MAX_WIDGETS_PER_BOARD) {
      pushToast('This board is full.', 'error');
      return;
    }
    const declared = firstWidget(app);
    if (!declared) {
      // An app with no widget of its own has nothing to place. Saying so beats
      // dropping an unrelated widget on the board and calling it a shortcut.
      pushToast(`${app.name} does not publish a desk widget.`);
      return;
    }
    const type = appWidgetTypeId(app.id, declared.id);
    if (widgets.some((widget) => widget.type === type)) {
      pushToast(`${app.name} is already on this desk.`);
      return;
    }
    const [w, h] = APP_WIDGET_SIZES[declared.size] || APP_WIDGET_SIZES.m;
    const width = Math.min(w, cols);
    const wanted = { x: Math.min(at?.x ?? 0, Math.max(0, cols - width)), y: at?.y ?? 0 };
    const placed = { i: nextWidgetId(widgets), type, ...wanted, w: width, h, cfg: {} };
    setWidgets(compact(pushDown([...widgets, placed], placed, cols)));
    setEdit(true);
    setSelected(placed.i);
    setAnnouncement(`${app.name} added to the desk.`);
  };

  const onWidgetMenu = (action, widget) => {
    if (action === 'remove') {
      setWidgets(compact(widgets.filter((entry) => entry.i !== widget.i)));
      setSelected(null);
      setAnnouncement('Widget removed.');
      return;
    }
    if (action === 'duplicate') {
      if (widgets.length >= MAX_WIDGETS_PER_BOARD) {
        pushToast('This board is full.', 'error');
        return;
      }
      const copy = {
        ...widget,
        i: nextWidgetId(widgets),
        ...findFreeSpot(widgets, widget.w, widget.h, cols),
      };
      setWidgets(compact([...widgets, copy]));
      setSelected(copy.i);
      setAnnouncement('Widget duplicated.');
      return;
    }
    if (action === 'config') setOptions(widget);
  };

  // Keyboard arrangement. A pointer gesture is not the only way to move a
  // widget: with a frame focused, arrows move it, Shift+arrows resize it and
  // Delete removes it, and every change is announced.
  const onKeyDown = (event) => {
    if (!edit) return;
    const frame = event.target.closest?.('.desk-frame');
    const id = frame?.dataset.widget;
    if (!id) return;
    const widget = widgets.find((entry) => entry.i === id);
    if (!widget) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      event.key
    ];
    if (step) {
      event.preventDefault();
      const [dx, dy] = step;
      const next = event.shiftKey
        ? {
            ...widget,
            w: Math.max(1, Math.min(cols - widget.x, widget.w + dx)),
            h: Math.max(1, widget.h + dy),
          }
        : {
            ...widget,
            x: Math.max(0, Math.min(cols - widget.w, widget.x + dx)),
            y: Math.max(0, widget.y + dy),
          };
      setWidgets(pushDown(widgets, next), { coalesceKey: `key:${id}` });
      setAnnouncement(
        event.shiftKey ? `${next.w} by ${next.h}.` : `Column ${next.x + 1}, row ${next.y + 1}.`,
      );
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      setWidgets(compact(widgets.filter((entry) => entry.i !== id)));
      setSelected(null);
      setAnnouncement('Widget removed.');
    }
  };

  // Ctrl+Z / Ctrl+Shift+Z while arranging, so the keyboard path is the one
  // people already have in their fingers.
  useEffect(() => {
    if (!edit) return undefined;
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [edit, undo, redo]);

  // Long-press on a widget enters Arrange mode on a phone, where there is no
  // hover and the toolbar buttons are a reach away. Cancelled by any real
  // movement, so it never fires while scrolling the board.
  const press = useRef(null);
  const onPointerDown = (event) => {
    if (edit || event.pointerType === 'mouse') return;
    const frame = event.target.closest?.('.desk-frame');
    const { clientX, clientY } = event;
    // On a frame the gesture arranges; on bare wallpaper it opens the wallpaper
    // menu — the same press, on the thing it is about.
    press.current = {
      x: clientX,
      y: clientY,
      timer: setTimeout(() => {
        press.current = null;
        if (frame) {
          setEdit(true);
          setSelected(frame.dataset.widget);
          setAnnouncement('Arranging the desk.');
        } else {
          openDeskMenu(clientX, clientY);
        }
      }, LONG_PRESS_MS),
    };
  };
  const endPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  const onPointerMove = (event) => {
    const started = press.current;
    if (!started) return;
    if (
      Math.abs(event.clientX - started.x) > LONG_PRESS_SLOP ||
      Math.abs(event.clientY - started.y) > LONG_PRESS_SLOP
    ) {
      endPress();
    }
  };
  useEffect(() => endPress, []);

  const busy = saving;
  const blocked = blocker.state === 'blocked';
  // With a window up the desk steps back behind it: see `.desk.has-windows`. It
  // comes forward again while an app is being dragged over it, or there would be
  // nothing to see where it is about to be dropped.
  const covered =
    !edit &&
    !dropping &&
    (phone ? Boolean(phoneShows) : (views.ordered || []).some((view) => !view.window?.minimized));

  return (
    <WorkspacePage scroll={false} scroller={board} className="desk-workspace">
      <DeskDataProvider>
        <div
          className={`desk${edit ? ' desk-arranging' : ''}${covered ? ' has-windows' : ''}`}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endPress}
          onPointerCancel={endPress}
          onDragEnter={(event) => {
            if (carriesApp(event.dataTransfer)) setDropping(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setDropping(false);
          }}
          onDrop={() => setDropping(false)}
          onContextMenu={(event) => {
            // Right-click bare wallpaper opens the wallpaper menu, like a
            // desktop; a widget keeps its own menu.
            if (edit || event.target.closest?.('.desk-frame')) return;
            event.preventDefault();
            openDeskMenu(event.clientX, event.clientY);
          }}
        >
          <div className="desk-board" ref={board}>
            {/* Search lives in the top bar, so the wallpaper carries only the
                arranging controls, and only while arranging. */}
            {edit && (
              <div className="desk-top">
                <div className="desk-top-actions">
                  <Button size="icon" aria-label="Undo" disabled={!canUndo || busy} onClick={undo}>
                    <ArrowCounterClockwise size={16} aria-hidden="true" />
                  </Button>
                  <Button size="icon" aria-label="Redo" disabled={!canRedo || busy} onClick={redo}>
                    <ArrowClockwise size={16} aria-hidden="true" />
                  </Button>
                  <Button ref={addButton} disabled={busy} onClick={() => setLibrary(true)}>
                    <Plus size={15} aria-hidden="true" />
                    Add widget
                  </Button>
                  <Button disabled={busy} onClick={cancel}>
                    Cancel
                  </Button>
                  <Button variant="primary" pending={busy} onClick={done}>
                    Done
                  </Button>
                </div>
              </div>
            )}
            {/* Nothing is drawn until the board this desktop actually saved has
                arrived, and the apps whose cards are on it. Showing the seeded
                default first and then rearranging it is worse than a moment of
                wallpaper, and it would be wrong on every desk but a brand new
                one. */}
            {loaded && (apps || appsError) && (
              <DeskGrid
                widgets={widgets}
                types={types}
                cols={cols}
                rowHeight={ROW_HEIGHT[boardKey]}
                gap={ROW_GAP[boardKey]}
                edit={edit}
                ctx={deskContext}
                selectedId={selected}
                onSelect={setSelected}
                onChange={(next) => setWidgets(next)}
                onWidgetMenu={onWidgetMenu}
                onViewMenu={(widget, x, y) => setWidgetMenu({ widget, x, y })}
                onAppDrop={dropApp}
                empty={
                  <div className="desk-empty">
                    This desk is empty.
                    {/* While arranging, the same button stands above the board. */}
                    {!edit && (
                      <Button size="small" onClick={() => setLibrary(true)}>
                        <Plus size={15} aria-hidden="true" />
                        Add widget
                      </Button>
                    )}
                  </div>
                }
              />
            )}
          </div>
          <p className="sr-only" role="status" aria-live="polite">
            {announcement}
          </p>
          {/* Windows sit over the board. They are not part of the arrangement
              session: moving a window is not arranging the desk. */}
          {!edit && (
            <DesktopViewHost
              views={views}
              desktop={desktops?.find((entry) => entry.id === selectedId)}
            />
          )}

          {/* The strip sits under the board rather than over it, so it never
              covers a widget, and it stays out of the way while arranging. */}
          {!phone && !edit && <DeskStatus />}
          {phone && !edit && (
            <div
              className="desk-swipe-up"
              aria-hidden="true"
              onPointerDown={(event) => {
                event.stopPropagation();
                swipeUp.onPointerDown(event);
              }}
              onPointerMove={swipeUp.onPointerMove}
              onPointerUp={swipeUp.onPointerUp}
              onPointerCancel={swipeUp.onPointerCancel}
            />
          )}
        </div>

        {library && (
          <WidgetLibrary
            types={types}
            cols={cols}
            onAdd={addWidget}
            onClose={() => setLibrary(false)}
          />
        )}

        {options && (
          <WidgetOptions
            widget={options}
            onClose={() => setOptions(null)}
            onSave={(cfg) =>
              setWidgets(
                widgets.map((entry) => (entry.i === options.i ? { ...entry, cfg } : entry)),
              )
            }
          />
        )}
      </DeskDataProvider>

      <ContextMenu
        open={Boolean(deskMenu)}
        x={deskMenu?.x || 0}
        y={deskMenu?.y || 0}
        items={deskMenuItems}
        label="Desk options"
        returnFocusRef={deskMenuButton}
        onClose={() => setDeskMenu(null)}
      />

      <ContextMenu
        open={Boolean(widgetMenu)}
        x={widgetMenu?.x || 0}
        y={widgetMenu?.y || 0}
        items={widgetMenuItems}
        label="Widget options"
        onClose={() => setWidgetMenu(null)}
      />

      <Dialog
        open={confirmLeave || blocked}
        pending={busy}
        aria-labelledby="desk-unsaved-title"
        onClose={() => {
          setConfirmLeave(false);
          if (blocked) blocker.reset();
        }}
      >
        <h2 id="desk-unsaved-title">Keep your changes to the desk?</h2>
        <p>You have moved things around without saving.</p>
        <div className="form-actions">
          <Button
            variant="primary"
            pending={busy}
            onClick={async () => {
              if (await done()) {
                setConfirmLeave(false);
                if (blocked) blocker.proceed();
              }
            }}
          >
            Save and leave
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              cancel();
              setConfirmLeave(false);
              if (blocked) blocker.proceed();
            }}
          >
            Discard
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setConfirmLeave(false);
              if (blocked) blocker.reset();
            }}
          >
            Cancel
          </Button>
        </div>
      </Dialog>
    </WorkspacePage>
  );
}
