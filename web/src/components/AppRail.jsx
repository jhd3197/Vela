import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLineDown,
  ArrowLineLeft,
  ArrowLineRight,
  ArrowLineUp,
  Moon,
  PushPin,
  PushPinSlash,
  SignOut,
  SquaresFour,
  Sun,
} from '@phosphor-icons/react';
import { coreApps, coreById, railGroup } from '../navigation.js';
import { useApps } from '../store.jsx';
import { api } from '../api.js';
import { useResource } from '../hooks/useResource.js';
import { useDeveloperTools } from '../developer.js';
import useLongPress from '../hooks/useLongPress.js';
import useThemeChoice from '../hooks/useThemeChoice.js';
import { useAuth } from './AuthGate.jsx';
import { useSettingsPopup } from './SettingsProvider.jsx';
import AppIcon from './AppIcon.jsx';
import HomeMark from './HomeMark.jsx';
import { useDesktops } from '../desktops/DesktopsProvider.jsx';
import useOpenApp from '../desktops/useOpenApp.js';
import usePhoneWindow from '../desktops/usePhoneWindow.js';
import { viewTile } from '../desktops/view-tile.js';
import { useAppsOverlay } from '../desktops/AppsOverlay.jsx';
import { carriesApp, readAppReference, writeAppReference } from '../desktops/app-reference.js';
import { hostSurfaceName } from '../shell/focus.js';
import { pinDropIndex, railItems, windowPlace, windowState } from '../shell/rail-items.js';
import ContextMenu from './ui/ContextMenu.jsx';
import { useAppSummaries } from '../desk/AppSummariesProvider.jsx';
import { flagged } from '../desk/summaries.js';
import { useOperationsContext } from '../operations/OperationsProvider.jsx';

/** A pin being dragged within the rail. Its own type, so nothing else mistakes it for an app. */
const PIN = 'application/x-vela-rail-pin';

/** The tile in a rail slot, a step smaller than the slot around it. */
const TILE = 36;

// Installed apps in a stable, status-independent order so a shortcut never
// moves while the user is reaching for it.
export function railApps(apps) {
  return (apps || [])
    .filter((app) => app.installed)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// A core app drawn as a rail tile: the same tile an installed app gets, with
// the tool's own Phosphor mark inside it.
function coreTile(entry) {
  return { id: entry.id, name: entry.label, glyph: entry.icon, color: entry.color };
}

/** What to call a window that has not been given a title. */
function viewName(view, apps) {
  if (view.title) return view.title;
  if (view.kind === 'app') return apps?.find((app) => app.id === view.appId)?.name || 'App';
  if (view.kind === 'host') return hostSurfaceName(view.surface);
  if (view.kind === 'web') {
    try {
      return new URL(view.url).hostname;
    } catch {
      return 'Web';
    }
  }
  return 'Agent';
}

/** A window's icon, the same one its bar has, or its first letter. */
function ViewTile({ view, apps, name }) {
  const tile = viewTile(view, apps, name);
  if (tile) return <AppIcon app={tile} size={TILE} />;
  return (
    <span className="rail-view-mark" aria-hidden="true">
      {name.slice(0, 1)}
    </span>
  );
}

/** The label that floats beside a slot. Decoration: the slot names itself. */
function Tip({ name, state }) {
  return (
    <span className="rail-tip" aria-hidden="true">
      <span className="rail-tip-name">{name}</span>
      {state ? <span className="rail-tip-state">{state}</span> : null}
    </span>
  );
}

// One slot on the rail: a pinned app or tool, an open window, or both at once.
//
// `place` is where its window is. The mark at the slot's edge is long for the
// one in front and short for one that is open behind it or put away, so which
// is which never depends on colour alone, and the name read out says the same.
function RailItem({
  label,
  to = null,
  place = null,
  // What the window is doing, for the tooltip.
  state = '',
  // This app's own page is what is on the stage.
  current = false,
  // The window that flies to this icon when it is put away.
  anchor,
  available = true,
  badge,
  attention = false,
  drag,
  drop = '',
  onPress,
  onMenu,
  children,
}) {
  // A finger that rested here asked for the menu. The click that follows when
  // it lifts is the same press ending, not a second request to open the app.
  const rested = useRef(false);
  const longPress = useLongPress(({ target }) => {
    if (!onMenu) return;
    rested.current = true;
    const box = target.getBoundingClientRect();
    onMenu({
      preventDefault() {},
      currentTarget: target,
      clientX: box.right,
      clientY: box.top,
    });
  });
  const press = (event) => {
    if (rested.current) {
      rested.current = false;
      event.preventDefault();
      return;
    }
    onPress?.(event);
  };

  const front = place === 'front' || current;
  const classes = (active) =>
    `rail-item${active || front ? ' rail-item-active' : place ? ' is-open' : ''}${drop}`;
  const shared = {
    'data-motion-anchor': anchor,
    'data-state': place || undefined,
    onClick: press,
    onContextMenu: onMenu,
    ...longPress,
    ...drag,
  };
  const body = (
    <>
      {children}
      <Tip name={label} state={state} />
      <span className="sr-only">
        {label}
        {place === 'minimized' ? ', minimized' : ''}
        {place === 'front' ? ', selected' : ''}
        {place === 'open' ? ', open' : ''}
        {available ? '' : ', needs reopening'}
        {attention ? ', needs your attention' : ''}
      </span>
      {badge ? (
        <span className="rail-badge" aria-hidden="true">
          {badge}
        </span>
      ) : null}
      {attention || !available ? <span className="rail-dot" aria-hidden="true" /> : null}
    </>
  );
  if (to) {
    return (
      <NavLink to={to} className={({ isActive }) => classes(isActive)} {...shared}>
        {body}
      </NavLink>
    );
  }
  // A NavLink says which page you are on by itself. A button that opens the
  // same app has to say it, or the rail looks unvisited to a screen reader.
  return (
    <button
      type="button"
      className={classes(false)}
      aria-current={current ? 'page' : undefined}
      aria-pressed={place ? place === 'front' : undefined}
      {...shared}
    >
      {body}
    </button>
  );
}

// The Vela rail: the mark, which shows the desk; one list of what is pinned and
// what is open; All apps; and Settings and the account at its foot.
//
// It is one column down the side of a wide screen and one row along the bottom
// of a phone, where the mark moves up to the top bar and the row keeps to what
// a thumb reaches for. It is rendered once and never covers the stage.
export default function AppRail() {
  const { apps, pinned, pinApp, unpinApp, movePin, placePin, pushToast } = useApps();
  // A pinned app is opened the same way it is opened anywhere else: as a
  // window on the desk, or as a page where a window is not the right answer.
  const openApp = useOpenApp();
  const { remote, logout } = useAuth();
  const { openSettings } = useSettingsPopup();
  const { appsOpen, closeApps, toggleApps } = useAppsOverlay();
  const { views } = useDesktops();
  const [theme, chooseTheme] = useThemeChoice();
  const developer = useDeveloperTools();
  const location = useLocation();
  const navigate = useNavigate();
  const { phone, shown: phoneShows } = usePhoneWindow();
  const onDesk = location.pathname === '/';
  const availableCount = (apps || []).filter((a) => !a.installed && a.supported).length;

  const [menu, setMenu] = useState(null); // { id, pinned, x, y }
  const menuOpener = useRef(null);
  // Where a pin, or an app from All apps, would land if dropped now.
  const [dropAt, setDropAt] = useState(null);
  const pinsGroup = useRef(null);
  const rail = useRef(null);
  // Tooltips wait a moment before showing, so a pointer crossing the rail
  // does not flash a label at every icon it passes. Once one has shown, the
  // next shows at once, until the pointer leaves the rail.
  const [tipsWarm, setTipsWarm] = useState(false);
  const warmTimer = useRef(0);
  useEffect(() => () => clearTimeout(warmTimer.current), []);

  const { data } = useAppSummaries();
  // Settings holds Health, so a failed check is what puts a dot on Settings.
  // It reads the same health sweep the desk and the System page list, rather
  // than fetching it again on a timer of its own; reading it never starts one.
  const { needsAttention } = useOperationsContext();
  // Who this server belongs to. The avatar is the one place the rail says it,
  // so it reads the setting rather than being handed a prop through the shell.
  const loadIdentity = useCallback((options) => api.getSettings(options), []);
  const { data: settingsData, refresh: refreshIdentity } = useResource(loadIdentity);
  const identity = settingsData?.identity || {};
  useEffect(() => {
    const onChanged = () => refreshIdentity();
    addEventListener('vela:identity-changed', onChanged);
    return () => removeEventListener('vela:identity-changed', onChanged);
  }, [refreshIdentity]);
  const healthFailing = needsAttention.some((item) => item.kind === 'doctor');
  const appsNeedingAttention = useMemo(
    () => new Set(flagged(data?.widgets).map((entry) => entry.appId)),
    [data],
  );

  const installed = useMemo(() => railApps(apps), [apps]);
  const byId = useMemo(() => new Map(installed.map((app) => [app.id, app])), [installed]);
  const coreIds = useMemo(() => new Set(coreApps(developer).map((entry) => entry.id)), [developer]);

  // Resolve each pinned id to something the rail can draw. Ids that no longer
  // name a core tool or an installed app are dropped, not shown as a blank.
  const pins = useMemo(() => {
    const resolved = [];
    for (const id of pinned) {
      if (coreIds.has(id)) {
        const entry = coreById(id);
        if (entry) resolved.push({ kind: 'core', id, entry });
      } else if (byId.has(id)) {
        resolved.push({ kind: 'app', id, app: byId.get(id) });
      }
    }
    return resolved;
  }, [pinned, coreIds, byId]);

  // The app whose own page is on the stage, which is how a phone shows one.
  const pageAppId = location.pathname.startsWith('/app/')
    ? decodeURIComponent(location.pathname.split('/')[2] || '')
    : null;
  const listed = useMemo(
    () =>
      railItems({
        pins,
        views: views.views,
        selectedView: views.layout?.selectedView,
        pageAppId: byId.has(pageAppId) ? pageAppId : null,
      }),
    [pins, views.views, views.layout?.selectedView, pageAppId, byId],
  );

  const openMenu = (next, event) => {
    event.preventDefault();
    menuOpener.current = event.currentTarget;
    setMenu({ ...next, x: event.clientX || 0, y: event.clientY || 0 });
  };

  const openFrom = useCallback(
    (id) => openApp(id, { returnTo: location.pathname }),
    [openApp, location.pathname],
  );

  // Where a window is on this screen. A phone shows one at most, and that a
  // computer has put one away says nothing about it here.
  const placeOf = (view) => {
    if (!phone) return windowPlace(view, views.layout, onDesk);
    if (!view) return null;
    return onDesk && view.id === phoneShows?.id ? 'front' : 'open';
  };

  // The three things an icon with a window means, and they stay three different
  // things. A window that is away comes back; the one you are already in goes
  // away; any other comes forward. None of them starts or ends anything.
  const pressView = (view) => {
    const place = placeOf(view);
    if (phone) {
      // An app is a page here. One of Vela's own windows is the whole screen,
      // and pressing it again leaves it.
      if (view.kind === 'app') {
        openFrom(view.appId);
        return;
      }
      views.goTo(place === 'front' ? null : view.id);
      if (!onDesk) navigate('/');
      return;
    }
    // Windows are drawn on the desk, so reaching for one means going there.
    // The ask below survives that navigation because it is recorded as state
    // rather than fired as an event.
    if (!onDesk) navigate('/');
    if (place === 'minimized' || place === 'front') views.toggleWindow(view.id);
    else views.patchView(view.id, { raise: true });
    if (views.layout?.selectedView !== view.id) views.select(view.id);
  };

  const menuItems = useMemo(() => {
    if (!menu) return [];
    const open = { label: 'Open', icon: SquaresFour, onSelect: () => openFrom(menu.id) };
    if (!menu.pinned) {
      return [open, { label: 'Pin to rail', icon: PushPin, onSelect: () => pinApp(menu.id) }];
    }
    const index = pins.findIndex((pin) => pin.id === menu.id);
    const items = pins[index]?.kind === 'app' ? [open] : [];
    items.push(
      {
        label: phone ? 'Move left' : 'Move up',
        icon: phone ? ArrowLineLeft : ArrowLineUp,
        disabled: index <= 0,
        onSelect: () => movePin(menu.id, 'up'),
      },
      {
        label: phone ? 'Move right' : 'Move down',
        icon: phone ? ArrowLineRight : ArrowLineDown,
        disabled: index < 0 || index >= pins.length - 1,
        onSelect: () => movePin(menu.id, 'down'),
      },
      { separator: true },
      { label: 'Unpin from rail', icon: PushPinSlash, onSelect: () => unpinApp(menu.id) },
    );
    return items;
  }, [menu, phone, pins, movePin, unpinApp, pinApp, openFrom]);

  // ---- dragging pins
  //
  // A pin can be dragged to a new place among the pins, and an installed app
  // dragged from All apps can be dropped among them to pin it there. The moves
  // in the pin's menu do the same from a keyboard.
  const dragFor = (pin) => ({
    draggable: true,
    'data-pin-id': pin.id,
    onDragStart: (event) => {
      event.dataTransfer.setData(PIN, pin.id);
      if (pin.kind === 'app') writeAppReference(event.dataTransfer, pin.app, 'rail');
      event.dataTransfer.effectAllowed = 'copyMove';
    },
    onDragEnd: () => setDropAt(null),
  });

  const dropIndexAt = (event) =>
    pinDropIndex(
      phone ? event.clientX : event.clientY,
      Array.from(pinsGroup.current?.querySelectorAll('[data-pin-id]') || []).map((node) =>
        node.getBoundingClientRect(),
      ),
      phone ? 'x' : 'y',
    );

  const pinsDrop = {
    onDragOver: (event) => {
      const types = Array.from(event.dataTransfer?.types || []);
      if (!types.includes(PIN) && !carriesApp(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = types.includes(PIN) ? 'move' : 'copy';
      const index = dropIndexAt(event);
      if (index !== dropAt) setDropAt(index);
    },
    onDragLeave: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setDropAt(null);
    },
    onDrop: (event) => {
      // The index is among the pins drawn; the stored list can also hold ids
      // that no longer name anything, so it is translated to a place there.
      const drawn = dropIndexAt(event);
      const index = drawn < pins.length ? pinned.indexOf(pins[drawn].id) : pinned.length;
      setDropAt(null);
      const moving = event.dataTransfer.getData(PIN);
      if (moving) {
        event.preventDefault();
        placePin(moving, index);
        return;
      }
      const app = readAppReference(event.dataTransfer);
      // Only something the rail can draw: an app that is installed here.
      if (app && byId.has(app.id)) {
        event.preventDefault();
        placePin(app.id, index);
      }
    },
  };

  const dropClass = (index) =>
    `${dropAt === index ? ' is-drop-before' : ''}${
      dropAt === pins.length && index === pins.length - 1 ? ' is-drop-after' : ''
    }`;

  // Where the tooltip for the slot under the pointer, or holding focus, belongs.
  // The list scrolls, and a label positioned inside it would be cut off at its
  // edge, so it is placed on the screen and the slot is measured for it.
  const aimTip = (event) => {
    const slot = event.target.closest?.('.rail-item, .rail-home');
    if (!slot || !rail.current) return;
    const box = slot.getBoundingClientRect();
    rail.current.style.setProperty('--rail-tip-y', `${Math.round(box.top + box.height / 2)}px`);
  };

  const windowProps = (view) =>
    view
      ? {
          place: placeOf(view),
          state: windowState(view, views.layout),
          anchor: view.id,
          available: view.available !== false,
        }
      : {};

  const pinItem = ({ pin, view }, index) => {
    const shared = {
      drag: dragFor(pin),
      drop: dropClass(index),
      onMenu: (event) => openMenu({ id: pin.id, pinned: true }, event),
      ...windowProps(view),
    };
    if (pin.kind === 'app') {
      return (
        <RailItem
          key={pin.id}
          {...shared}
          label={pin.app.name}
          current={pageAppId === pin.id}
          attention={appsNeedingAttention.has(pin.id)}
          // A phone shows an app as a page, so there the icon goes to that even
          // when a window for the app is open on this desktop.
          onPress={() => (view && !phone ? pressView(view) : openFrom(pin.id))}
        >
          <AppIcon app={pin.app} size={TILE} />
        </RailItem>
      );
    }
    const popup = pin.entry.popup;
    return (
      <RailItem
        key={pin.id}
        {...shared}
        label={pin.entry.label}
        to={popup ? null : pin.entry.to}
        badge={pin.id === 'library' && availableCount > 0 ? availableCount : null}
        onPress={popup ? () => (view && !phone ? pressView(view) : openSettings()) : undefined}
      >
        <AppIcon app={coreTile(pin.entry)} size={TILE} />
      </RailItem>
    );
  };

  const dark = theme === 'dark';
  const settings = listed.settings;
  // On a phone Settings is a screen of its own, opened and closed there.
  const settingsPlace = phone ? null : placeOf(settings);

  return (
    <nav
      ref={rail}
      className="rail"
      aria-label="Vela"
      data-tips-warm={tipsWarm || undefined}
      onFocus={aimTip}
      onPointerOver={(event) => {
        aimTip(event);
        if (tipsWarm || !event.target.closest?.('.rail-item, .rail-home')) return;
        clearTimeout(warmTimer.current);
        warmTimer.current = setTimeout(() => setTipsWarm(true), 400);
      }}
      onPointerLeave={() => {
        clearTimeout(warmTimer.current);
        warmTimer.current = setTimeout(() => setTipsWarm(false), 300);
      }}
      // All apps is a launcher, so anything else chosen on the rail puts it
      // away first, the way clicking a taskbar item closes a Start menu. Its
      // own button and the mark each do that themselves.
      onClickCapture={(event) => {
        if (appsOpen && !event.target.closest?.('.rail-home, .rail-all')) closeApps();
      }}
    >
      {phone ? null : <HomeMark />}

      <div className="rail-apps">
        {listed.pinned.length > 0 && (
          <div
            ref={pinsGroup}
            className="rail-apps-group rail-pins"
            aria-label="Pinned apps"
            role="group"
            data-drop-at={dropAt ?? undefined}
            {...pinsDrop}
          >
            {listed.pinned.map(pinItem)}
          </div>
        )}

        {(listed.open.length > 0 || listed.page) && (
          <div className="rail-apps-group rail-views" aria-label="Open windows" role="group">
            {listed.open.map((view) => {
              const name = viewName(view, apps);
              const pinnable = view.kind === 'app' && byId.has(view.appId);
              return (
                <RailItem
                  key={view.id}
                  label={name}
                  current={view.kind === 'app' && view.appId === pageAppId}
                  attention={view.kind === 'app' && appsNeedingAttention.has(view.appId)}
                  onPress={() => pressView(view)}
                  onMenu={
                    pinnable
                      ? (event) => openMenu({ id: view.appId, pinned: false }, event)
                      : undefined
                  }
                  {...windowProps(view)}
                >
                  <ViewTile view={view} apps={apps} name={name} />
                </RailItem>
              );
            })}
            {listed.page ? (
              <RailItem
                label={byId.get(listed.page).name}
                current
                attention={appsNeedingAttention.has(listed.page)}
                onPress={() => openFrom(listed.page)}
                onMenu={(event) => openMenu({ id: listed.page, pinned: false }, event)}
              >
                <AppIcon app={byId.get(listed.page)} size={TILE} />
              </RailItem>
            ) : null}
          </div>
        )}
      </div>

      {listed.pinned.length + listed.open.length > 0 || listed.page ? (
        <span className="rail-divider" aria-hidden="true" />
      ) : null}

      <button
        type="button"
        className={`rail-item rail-all${appsOpen ? ' rail-item-active' : ''}`}
        aria-label="All apps"
        aria-expanded={appsOpen}
        onClick={toggleApps}
      >
        <SquaresFour size={22} aria-hidden="true" />
        <Tip name="All apps" />
      </button>

      <div className="rail-foot">
        {railGroup('foot', developer).map(({ to, label, icon: Icon }) => (
          <button
            key={to}
            type="button"
            className={`rail-item${
              settingsPlace === 'front' ? ' rail-item-active' : settingsPlace ? ' is-open' : ''
            }`}
            aria-haspopup={settings ? undefined : 'dialog'}
            aria-pressed={settingsPlace ? settingsPlace === 'front' : undefined}
            aria-describedby={healthFailing ? 'rail-health-attention' : undefined}
            data-motion-anchor={settings?.id}
            data-state={settingsPlace || undefined}
            onClick={() => (settings && !phone ? pressView(settings) : openSettings())}
          >
            <Icon size={22} aria-hidden="true" />
            {healthFailing ? <span className="rail-dot is-failing" aria-hidden="true" /> : null}
            <Tip name={label} state={settings ? windowState(settings, views.layout) : ''} />
            <span className="sr-only">
              {label}
              {settingsPlace === 'minimized' ? ', minimized' : ''}
              {settingsPlace === 'front' ? ', selected' : ''}
            </span>
            {healthFailing ? (
              <span id="rail-health-attention" hidden>
                Something needs your attention in Health
              </span>
            ) : null}
          </button>
        ))}
        {phone ? null : (
          <button
            type="button"
            className="rail-item"
            aria-pressed={dark}
            aria-label="Dark theme"
            onClick={() =>
              chooseTheme(dark ? 'light' : 'dark').catch((error) =>
                pushToast(error.message || 'Could not save the theme.', 'error'),
              )
            }
          >
            {dark ? <Sun size={21} aria-hidden="true" /> : <Moon size={21} aria-hidden="true" />}
            <Tip name={dark ? 'Go light' : 'Go dark'} />
          </button>
        )}
        {/* The foot avatar: who this is. It opens the same Settings the gear
            does, on General, where the two names are edited. Without a name
            there is nothing true to draw, so it is not drawn. */}
        {identity.initial && !phone ? (
          <button
            type="button"
            className="rail-item rail-avatar-item"
            aria-haspopup="dialog"
            aria-label={`${identity.displayName || 'You'}${
              identity.serverName ? ` · ${identity.serverName}` : ''
            } — open General settings`}
            onClick={() => openSettings('general')}
          >
            <span className="rail-avatar" aria-hidden="true">
              {identity.initial}
            </span>
            <Tip name={identity.displayName || 'You'} state={identity.serverName} />
          </button>
        ) : null}
        {remote && (
          <button type="button" className="rail-item" aria-label="Sign out" onClick={logout}>
            <SignOut size={21} aria-hidden="true" />
            <Tip name="Sign out" />
          </button>
        )}
      </div>

      <ContextMenu
        open={Boolean(menu)}
        x={menu?.x || 0}
        y={menu?.y || 0}
        items={menuItems}
        label="Rail actions"
        returnFocusRef={menuOpener}
        onClose={() => setMenu(null)}
      />
    </nav>
  );
}
