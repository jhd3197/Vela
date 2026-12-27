import { useLocation, useNavigate } from 'react-router-dom';
import { useAppsOverlay } from '../desktops/apps-overlay-context.js';
import { useDesktops } from '../desktops/DesktopsProvider.jsx';
import usePhoneWindow from '../desktops/usePhoneWindow.js';
import { comboLabel } from '../shell/keys.js';

// The mark: the way back to the desk. From a page it goes there. On the desk it
// puts the windows away so the desk can be seen, and pressed again brings back
// exactly the ones it put away. It heads the rail, and on a phone, where the
// rail lies along the bottom, it stands at the start of the top bar. There it
// only leaves what this screen was showing: the windows are the computer's, and
// a tap on a phone must not clear somebody's desk.
export default function HomeMark() {
  const { views } = useDesktops();
  const { appsOpen, closeApps } = useAppsOverlay();
  const location = useLocation();
  const navigate = useNavigate();
  const onDesk = location.pathname === '/';
  const { phone, shown } = usePhoneWindow();
  const covered = phone
    ? Boolean(shown)
    : (views.ordered || []).some((view) => !view.window?.minimized);

  return (
    <button
      type="button"
      className="rail-home"
      aria-label="Show the desk"
      aria-pressed={onDesk && !covered && !appsOpen}
      onClick={() => {
        if (phone) views.goTo(null);
        if (appsOpen) closeApps();
        else if (!onDesk) navigate('/');
        else if (!phone && (covered || views.desktopShown)) views.showDesktop();
      }}
    >
      <img className="rail-mark" src="/vela-mark.png" alt="" aria-hidden="true" />
      <span className="rail-tip" aria-hidden="true">
        <span className="rail-tip-name">Show the desk</span>
        <span className="rail-tip-state">{comboLabel('show-desktop')}</span>
      </span>
    </button>
  );
}
