// Vela's top bar: where you are, how to find anything, and what is going on.
//
// It is the top edge of the frame, in the same material as the rail beside it.
// The left says which desktop this is and carries the menus of the app in
// front, when that app declares any. The middle is search, which is also how
// you ask. The right holds what must be reachable from anywhere: items apps
// have published while they run, quick settings, notifications, and the time.
//
// Three rules hold it together. **The bar is shell chrome, not page content**:
// it is rendered once, by `Shell`, and it does not remount when you navigate.
// **The bar draws; apps do not.** An app declares menu labels in its manifest
// and publishes status items as data; every pixel here is a host component, and
// nothing an app sends is ever interpreted as markup, as a URL or as a colour.
// **There is one bar.** A window that fills the stage has its own, so this one
// then draws nothing of itself: it lays its right-hand items over that bar,
// beside the window's controls, and folds search into an icon among them.
//
// On a phone it is the mark, search and the bell. The rest is one tap away on
// the rail or in the desk's own menu, and there is no second line for it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useMatch, useNavigate } from 'react-router-dom';
import {
  BatteryHigh,
  Bell,
  CalendarBlank,
  Check,
  CloudSun,
  Clock,
  Database,
  DownloadSimple,
  Envelope,
  Globe,
  Heart,
  LockSimple,
  MoonStars,
  MusicNote,
  Pulse,
  Sun,
  Thermometer,
  UploadSimple,
  WarningCircle,
  WifiHigh,
} from '@phosphor-icons/react';
import AppIcon from '../components/AppIcon.jsx';
import GlobalSearch from '../components/GlobalSearch.jsx';
import HomeMark from '../components/HomeMark.jsx';
import NotificationBell from '../components/NotificationBell.jsx';
import QuickSettings from './QuickSettings.jsx';
import ContextMenu from '../components/ui/ContextMenu.jsx';
import DesktopSwitcher from '../desktops/DesktopSwitcher.jsx';
import { useAppsOverlay } from '../desktops/apps-overlay-context.js';
import { useDesktops } from '../desktops/DesktopsProvider.jsx';
import useMediaQuery from '../hooks/useMediaQuery.js';
import { PHONE } from '../breakpoints.js';
import { dashboardPages } from '../navigation.js';
import { useApps } from '../store.jsx';
import { resolveFocus } from './focus.js';
import { useStageFilled } from './stage.js';
import { MENU_ACTIONS } from './topbar-contract.js';
import { useTopBarItems } from './TopBarProvider.jsx';

// The vetted icon set, as components. An app names a key; it can never reach
// past this map, which is the difference between "choose an icon" and "point
// the bar at an image". Keep it in step with `STATUS_ICONS` in
// `topbar-contract.js` and with the list in `docs/CONTRACT.md`.
const ICONS = {
  battery: BatteryHigh,
  bell: Bell,
  calendar: CalendarBlank,
  check: Check,
  clock: Clock,
  cloud: CloudSun,
  database: Database,
  download: DownloadSimple,
  envelope: Envelope,
  globe: Globe,
  heart: Heart,
  lock: LockSimple,
  moon: MoonStars,
  music: MusicNote,
  pulse: Pulse,
  sun: Sun,
  thermometer: Thermometer,
  upload: UploadSimple,
  warning: WarningCircle,
  wifi: WifiHigh,
};

/** The clock, to the minute. A second hand in a menu bar is a distraction. */
function useMinute() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    // Line up with the next minute rather than ticking every sixty seconds
    // from whenever the dashboard happened to load, so the displayed time
    // changes when the minute does.
    let timer = null;
    const schedule = () => {
      const delay = 60000 - (Date.now() % 60000);
      timer = setTimeout(() => {
        setNow(new Date());
        schedule();
      }, delay);
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);
  return now;
}

/**
 * One published item: a mark, a word, or both.
 *
 * Whose it is is part of it. There is no room in a 44-pixel strip to write an
 * app's name beside a temperature, so it goes in the tooltip and in the
 * accessible name instead — a thing in somebody's menu bar should never be
 * anonymous, which is the same rule the desk's widgets follow.
 */
function StatusItem({ item, appName, onOpen }) {
  const Icon = item.icon ? ICONS[item.icon] : null;
  const tone = item.tone && item.tone !== 'neutral' ? ` is-${item.tone}` : '';
  const said = item.title || item.label || '';
  const name = appName || item.appId;
  return (
    <button
      type="button"
      className={`topbar-status${tone}`}
      title={said ? `${name}: ${said}` : name}
      aria-label={said ? `${name}: ${said}` : name}
      onClick={() => onOpen(item)}
    >
      {Icon ? <Icon className="topbar-status-mark" size={15} aria-hidden="true" /> : null}
      {tone && !Icon ? <span className="topbar-status-mark" aria-hidden="true" /> : null}
      {item.label ? <span className="topbar-status-label">{item.label}</span> : null}
    </button>
  );
}

export default function TopBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { apps } = useApps();
  const { desktops, views } = useDesktops();
  const { items } = useTopBarItems();
  const phone = useMediaQuery(PHONE);
  const filled = useStageFilled();
  const { appsOpen, closeApps } = useAppsOverlay();
  const now = useMinute();
  // An app's own full-screen page. Its id is not in the page table — that
  // route is not a dashboard page — so it is read from the path here and
  // handed to the resolver rather than guessed at inside it.
  const appRoute = useMatch('/app/:id');
  // Which menu is open, and where to draw it. One at a time: a menu bar with
  // two menus down is a menu bar that has lost track of itself.
  const [menu, setMenu] = useState(null);
  const menuButtons = useRef(new Map());

  // The page table is passed in rather than imported by the resolver: that
  // module stays free of every page component so its rules can be checked
  // without a browser.
  const focus = useMemo(
    () =>
      resolveFocus({
        pathname: location.pathname,
        views,
        apps,
        appId: appRoute?.params?.id || null,
        pages: dashboardPages,
      }),
    [location.pathname, appRoute?.params?.id, views, apps],
  );

  // Close whatever is open when focus moves: the menus belonged to the app
  // that had focus a moment ago, and leaving one down over a different app's
  // name is how somebody chooses the wrong thing.
  useEffect(() => setMenu(null), [focus.appId, focus.name]);

  const app = focus.appId ? apps?.find((entry) => entry.id === focus.appId) : null;
  const menus = app?.topbarMenus || [];

  /** What a menu item's action does. Two verbs, both of them the host's own. */
  const perform = (action) => {
    setMenu(null);
    if (!MENU_ACTIONS.includes(action)) return;
    if (action === 'close' && focus.viewId) {
      views.close(focus.viewId);
      return;
    }
    // `close` on an app's own page, and `return` anywhere, mean the same
    // thing: leave the app and go back to the desk. The window, if there is
    // one, stays open — returning is not closing.
    navigate('/');
  };

  const openMenu = (id) => {
    if (menu === id) {
      setMenu(null);
      return;
    }
    setMenu(id);
  };

  const raise = (item) => {
    // The only thing a published item does. Not a link, not an action: the app
    // asked for attention and this is where attention goes.
    //
    // An item published from the app's own full-screen page has no window to
    // raise — you are already looking at the app — so it does nothing, and an
    // item whose window has since closed does nothing either rather than
    // selecting whatever took that id's place.
    if (!views.ordered?.some((view) => view.id === item.viewId)) return;
    navigate('/');
    views.select(item.viewId);
    views.patchView(item.viewId, { minimized: false, raise: true }, { immediate: true });
  };

  // How much of the bar underneath these items cover, so the window that fills
  // the stage can keep its tabs out from under them. Measured rather than
  // assumed: apps add and remove status items while they run.
  const side = useRef(null);
  useLayoutEffect(() => {
    const element = side.current;
    if (!filled || !element) return undefined;
    const root = document.documentElement;
    const measure = () =>
      root.style.setProperty('--topbar-side', `${Math.ceil(element.offsetWidth)}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--topbar-side');
    };
  }, [filled]);

  const open = menus.find((entry) => entry.id === menu) || null;
  const anchor = menu ? menuButtons.current.get(menu) : null;
  const box = anchor?.getBoundingClientRect();

  // All apps is a launcher, so reaching for anything else on the frame puts it
  // away first. On the press rather than the click, and without taking focus
  // back: a press on the search field is about to put the caret there.
  const leaveApps = appsOpen ? () => closeApps({ refocus: false }) : undefined;

  const menuBar = menus.length ? (
    <nav className="topbar-menus" aria-label={`${focus.name} menus`}>
      {menus.map((entry) => (
        <button
          key={entry.id}
          type="button"
          className={`topbar-menu${menu === entry.id ? ' is-open' : ''}`}
          aria-haspopup="menu"
          aria-expanded={menu === entry.id}
          ref={(node) => {
            if (node) menuButtons.current.set(entry.id, node);
            else menuButtons.current.delete(entry.id);
          }}
          onClick={() => openMenu(entry.id)}
        >
          {entry.label}
        </button>
      ))}
    </nav>
  ) : null;

  if (phone) {
    return (
      <header className="topbar topbar-phone" onPointerDownCapture={leaveApps}>
        <HomeMark />
        <GlobalSearch />
        {desktops.length > 1 ? <DesktopSwitcher /> : null}
        <NotificationBell />
      </header>
    );
  }

  return (
    <header className={`topbar${filled ? ' is-over-window' : ''}`} onPointerDownCapture={leaveApps}>
      {filled ? null : (
        <>
          <div className="topbar-lead">
            <DesktopSwitcher />
            {/* Menus need to say whose they are. An app that declares none is
                already named by its own window, so the bar does not repeat it. */}
            {menuBar ? (
              <>
                <AppIcon app={app} size={20} />
                <span className="topbar-name">{focus.name}</span>
                {menuBar}
              </>
            ) : null}
          </div>
          <GlobalSearch />
        </>
      )}

      <div className="topbar-side" ref={side}>
        {filled ? menuBar : null}
        {items.length ? (
          <div className="topbar-statuses">
            {items.map((item) => (
              <StatusItem
                key={`${item.viewId}:${item.id}`}
                item={item}
                appName={apps?.find((entry) => entry.id === item.appId)?.name}
                onOpen={raise}
              />
            ))}
          </div>
        ) : null}
        {filled ? <GlobalSearch compact centered /> : null}
        <QuickSettings />
        <NotificationBell />
        <time className="topbar-clock" dateTime={now.toISOString()}>
          {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </time>
      </div>

      {open && box ? (
        <ContextMenu
          open
          x={box.left}
          y={box.bottom + 4}
          label={`${open.label} menu`}
          // An item whose action this host does not perform is still drawn —
          // the app declared it and hiding it would make the menu lie about
          // what the app offers — but it is inert rather than a button that
          // silently does nothing when clicked.
          items={open.items.map((item) => ({
            label: item.label,
            disabled: !MENU_ACTIONS.includes(item.action),
            onSelect: () => perform(item.action),
          }))}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </header>
  );
}
