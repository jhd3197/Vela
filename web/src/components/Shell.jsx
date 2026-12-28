import { Outlet, useLocation } from 'react-router-dom';
import { useApps } from '../store.jsx';
import AppRail from './AppRail.jsx';
import Toasts from './Toasts.jsx';
import WelcomeSetup from './WelcomeSetup.jsx';
import { useSettingsPopup } from './SettingsProvider.jsx';
import { useGlobalShortcuts } from '../shortcuts.js';
import ShortcutSheet from './ui/ShortcutSheet.jsx';
import TopBar from '../shell/TopBar.jsx';
import { useStageFilled } from '../shell/stage.js';
import useDocumentTitle from '../shell/useDocumentTitle.js';
import DesktopOverview from '../desktops/DesktopOverview.jsx';
import { useDesktops } from '../desktops/DesktopsProvider.jsx';
import { useFrameWallpaper } from '../desk/wallpaper.js';
import useMediaQuery from '../hooks/useMediaQuery.js';
import { PHONE } from '../breakpoints.js';

// The outer shell: one frame around a stage. The rail and the top bar are the
// frame, drawn in one material: the desktop's own picture, out of focus. The
// stage is whatever you are looking at: the desk and that picture in focus, a
// page, or a window that fills it. The frame stays at every width, so every
// destination and every pinned app is one tap away with no hamburger step. On a
// phone the rail lies along the bottom, where a thumb is, and the bar keeps to
// the mark, search and the bell.
//
// The shell renders once around every host route and never remounts on
// navigation. An app's own page renders its own `Shell` around itself so the
// same rail names and selects it.
//
// A window that fills the stage brings its own bar, so the top bar gives up its
// place and lays what is left of it over that one (see `shell/stage.js`). There
// is no room for both on a phone, so there the app's bar simply replaces it.
// The bar is not rendered then, rather than hidden: one bell polls and one
// search listens for the shortcut, never two with one of them invisible.
export default function Shell({ children }) {
  const location = useLocation();
  const { settingsOpen } = useSettingsPopup();
  const { toasts, toastProps } = useApps();
  const hasChildren = Boolean(children);
  const phone = useMediaQuery(PHONE);
  const filled = useStageFilled();
  const { appearance, appearanceLoaded } = useDesktops();
  useFrameWallpaper(appearanceLoaded ? appearance : null);
  // One shell is mounted at a time (the routed pages, or an app workspace that
  // renders its own), so the global shortcut listener is owned here.
  const { shortcutsOpen, closeShortcuts } = useGlobalShortcuts();
  useDocumentTitle();

  return (
    <div className="shell-top">
      <div className="shell">
        <AppRail />
        <div className="shell-main">
          {phone && filled ? null : <TopBar />}
          <div className="workspace">{children || <Outlet />}</div>
        </div>

        <Toasts toasts={toasts} toastProps={toastProps} />
        <ShortcutSheet open={shortcutsOpen} onClose={closeShortcuts} />
        <DesktopOverview />
        {!hasChildren && !settingsOpen && <WelcomeSetup key={location.key} />}
      </div>
    </div>
  );
}
