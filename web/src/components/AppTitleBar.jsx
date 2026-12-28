import { useRef, useState } from 'react';
import {
  ArrowSquareOut,
  ArrowsClockwise,
  DotsThree,
  GearSix,
  PlusCircle,
  PushPin,
  PushPinSlash,
  Stop,
  X,
} from '@phosphor-icons/react';
import { tileColor, toneStyle } from '../appTint.js';
import AppTabs from '../shell/AppTabs.jsx';
import AppIcon from './AppIcon.jsx';
import ContextMenu from './ui/ContextMenu.jsx';

// What the bar says about an app that is not simply running. One that is says
// so by being there.
const STATES = {
  starting: 'Opening…',
  stopped: 'Stopped',
  unsupported: 'Not supported',
  unavailable: 'Unavailable',
};

// The bar of an app's own page, which is the bar its window has: the same
// colour, the app's name, the tabs it handed over, and a control that closes
// it. In place of minimize and maximize, which a page has no use for, is a menu
// of what there is to do with an app: pin it, put its widget on the desk, reach
// its settings, reload it, open it in a new tab, stop it. It stands where the
// top bar was (`shell/stage.js`), so search and notifications are laid on it.
// `appearance: 'dark'` draws it in the dark tokens whatever the hub theme is,
// so a dark app is not topped by a light strip.
export default function AppTitleBar({
  app,
  state,
  loading,
  appearance = 'auto',
  tabs = null,
  onLeaveBar,
  pinned = false,
  onPin,
  onUnpin,
  canAddWidget = false,
  onAddWidget,
  onAppSettings,
  onHideBar,
  onReload,
  onOpenNewTab,
  onStop,
  canStop = false,
  onClose,
}) {
  const [menu, setMenu] = useState(null);
  const menuButton = useRef(null);
  const name = app?.name || 'App';

  const items = [];
  items.push(
    pinned
      ? { label: 'Unpin from rail', icon: PushPinSlash, onSelect: onUnpin }
      : { label: 'Pin to rail', icon: PushPin, onSelect: onPin },
  );
  if (canAddWidget)
    items.push({ label: 'Add widget to desk', icon: PlusCircle, onSelect: onAddWidget });
  if (onAppSettings) items.push({ label: 'App settings', icon: GearSix, onSelect: onAppSettings });
  if (onHideBar) items.push({ label: 'Hide app bar', icon: X, onSelect: onHideBar });
  items.push({ separator: true });
  if (onReload) items.push({ label: 'Reload app', icon: ArrowsClockwise, onSelect: onReload });
  if (onOpenNewTab)
    items.push({ label: 'Open in new tab', icon: ArrowSquareOut, onSelect: onOpenNewTab });
  if (canStop) items.push({ label: 'Stop app', icon: Stop, onSelect: onStop });
  items.push({ label: 'Close', icon: X, onSelect: onClose });

  return (
    <header
      className="app-titlebar window-bar"
      data-theme={appearance === 'dark' ? 'dark' : undefined}
      style={toneStyle(tileColor(app))}
    >
      {app ? (
        <span className="window-icon" aria-hidden="true">
          <AppIcon app={app} size={20} />
        </span>
      ) : null}
      <span className="window-title">{name}</span>
      <AppTabs name={name} state={tabs} onLeave={onLeaveBar} />
      {STATES[state] ? <span className="window-status">{STATES[state]}</span> : null}
      <div className="window-controls">
        <button
          ref={menuButton}
          type="button"
          className="window-control"
          aria-label="App menu"
          aria-haspopup="menu"
          aria-expanded={Boolean(menu)}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            setMenu({ x: box.right - 200, y: box.bottom + 4 });
          }}
        >
          <DotsThree size={18} weight="bold" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="window-control window-close"
          aria-label={`Close ${name}`}
          title="Close"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {loading ? <span className="window-busy-bar" aria-hidden="true" /> : null}
      <ContextMenu
        open={Boolean(menu)}
        x={menu?.x || 0}
        y={menu?.y || 0}
        items={items}
        label={`${name} menu`}
        returnFocusRef={menuButton}
        onClose={() => setMenu(null)}
      />
    </header>
  );
}
