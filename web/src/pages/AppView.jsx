import Button from '../components/ui/Button.jsx';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useLocation, useBlocker } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { isCompanionApp, isManagedApp, isProcessApp } from '../api.js';
import { useApps, useAppStatus } from '../store.jsx';
import AppIcon from '../components/AppIcon.jsx';
import AppTitleBar from '../components/AppTitleBar.jsx';
import Shell from '../components/Shell.jsx';
import { addAppWidgetToDesk, firstWidget } from '../desk/addAppWidget.js';
import { useDesktops } from '../desktops/DesktopsProvider.jsx';
import AppDataMigration from '../components/AppDataMigration.jsx';
import AppConnection from '../components/AppConnection.jsx';
import AppSettingsDrawer from '../components/AppSettingsDrawer.jsx';
import { PermissionNotice } from '../components/AppPermissions.jsx';
import Dialog from '../components/ui/Dialog.jsx';
import useAppFrame from '../desktops/view-lifecycle.js';
import { useFillStage } from '../shell/stage.js';
import { useTopBarItems } from '../shell/TopBarProvider.jsx';
import useViewport from '../hooks/useViewport.js';
import { intersectRect, occlusionOf, visibleRect } from '../viewport.js';
import ConnectedAppView from '../components/ConnectedAppView.jsx';
import ManagedAppView from '../components/ManagedAppView.jsx';
import CompanionAppView from '../components/CompanionAppView.jsx';
import { reportAppActivity } from '../components/SecurityProvider.jsx';
import { readLocal, writeLocal } from '../storage.js';
import { openExternal } from '../clipboard.js';

export default function AppView() {
  const { id } = useParams();
  const [attempt, setAttempt] = useState(0);
  const { apps, refreshApps } = useApps();
  const app = apps?.find((item) => item.id === id);
  if (app?.kind === 'connected-web') return <ConnectedAppView key={id} app={app} />;
  // A managed web app runs on an address of its own and is entered through a
  // launch ticket, so it has nothing in common with the same-origin frame the
  // workspace below builds for a packaged app.
  if (isManagedApp(app)) return <ManagedAppView key={id} app={app} onStatus={refreshApps} />;
  // A companion app has its own window on the Vela computer. What Vela shows is
  // the part that travels: its widgets and its buttons.
  if (isCompanionApp(app)) return <CompanionAppView key={id} app={app} onStatus={refreshApps} />;
  return (
    <Workspace key={`${id}:${attempt}`} id={id} retry={() => setAttempt((value) => value + 1)} />
  );
}

function Workspace({ id, retry }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { apps, busyIds, openApp, openingId, runAction, pushToast, pinned, pinApp, unpinApp } =
    useApps();
  // "Add widget to desk" means the desk being looked at, not whichever one
  // happens to come first.
  const { selectedId } = useDesktops();
  const { status } = useAppStatus(id);
  const summary = apps?.find((item) => item.id === id);
  const app = summary && { ...summary, ...status };
  const isolated = summary?.schemaVersion === 2;
  const surface = summary?.view?.surface || 'embedded';
  const appearance = summary?.view?.appearance || 'auto';
  const running = Boolean(app?.running && app?.url && surface === 'embedded');
  const [compact, setCompact] = useState(() => readLocal(`vela.chrome.${id}`) === 'compact');
  const requestedMode = summary?.view?.chrome || 'compact';
  // A removed or unknown app has no declared presentation. Recover it inside the
  // shell so the rail offers a clear path back instead of a bare interstitial.
  const missing = apps !== null && !summary;
  const mode = missing
    ? 'hub'
    : requestedMode === 'seamless' && compact
      ? 'compact'
      : requestedMode;
  // Everything but `seamless` is hosted by the shell: the rail names and selects
  // the app; the bar above the frame carries the app's own controls, and stands
  // where the top bar was.
  const hosted = mode !== 'seamless';
  useFillStage(hosted ? 'page' : null);
  const [menu, setMenu] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dirty, setDirty] = useState({ dirty: false, canSave: false });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [confirmLeave, setConfirmLeave] = useState(false);
  // One host-owned measurement, shared with the shell and every other consumer.
  const view = useViewport();
  const frame = useRef(null),
    exitControl = useRef(null),
    cancelButton = useRef(null);
  const menuRef = useRef(null),
    menuButton = useRef(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirtyRef.current.dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  const returnTo = useRef(location.state?.returnTo || '/apps');
  const leave = () => {
    dirtyRef.current = { dirty: false, canSave: false };
    if (blocker.state === 'blocked') blocker.proceed();
    else navigate(returnTo.current, { state: { restoreLauncher: true } });
  };
  const requestLeave = () => {
    setMenu(false);
    if (dirtyRef.current.dirty) setConfirmLeave(true);
    else leave();
  };
  const leaveRef = useRef(requestLeave);
  leaveRef.current = requestLeave;

  // The context the bridge sends is computed from the frame's measured box and
  // the session, and the session comes from the hook below. The ref is what
  // unties that: it is declared here and filled in once both exist, so the
  // bridge — which only calls it after the first render — always finds the
  // current one.
  const contextRef = useRef(() => ({}));
  const topbar = useTopBarItems();
  // The app's own tabs, once it has handed them over for the bar.
  const [tabs, setTabs] = useState(null);

  // The session, the bridge and their teardown are shared with the desktop's
  // windows: two copies of "open a session, attach a bridge, revoke on the way
  // out" would be two places for the revoke to be forgotten.
  const {
    session,
    ready,
    error,
    setError,
    save,
    updateContext,
    disconnect,
    chooseTab,
    runTabAction,
  } = useAppFrame({
    appId: id,
    enabled: running && isolated,
    frameRef: frame,
    contextRef,
    onDirty: (state) => {
      // Editing inside the frame is real activity. The host cannot see the
      // keystrokes, so the app's own dirty report stands in for them and
      // keeps the inactivity lock from firing mid-sentence.
      reportAppActivity();
      setDirty(state);
    },
    onNavigate: () => leaveRef.current(),
    // The page is not a window, so its items are keyed by the route instead.
    // They still clear when the bridge does; there is simply no window for
    // clicking one to raise, which is right — you are already in the app.
    onTopBarItems: (items) => topbar.publish(`page:${id}`, id, items),
    // An app that has the whole screen to itself has no bar to put them in, so
    // it is told that they are not showing and keeps drawing its own.
    onTabs: (state) => {
      const drawn = Boolean(state) && hosted;
      setTabs(drawn ? { ...state, choose: chooseTab, act: runTabAction } : null);
      return drawn;
    },
  });

  // The shared service already coalesces viewport events; the app only needs
  // the resulting geometry once it settles.
  useEffect(() => {
    updateContext();
  }, [mode, view, updateContext]);

  // While the frame connects, the window shows the app centred over a dimmed
  // ground; if `vela:ready` never arrives, a timeout turns that into a plain
  // "did not respond" with a way to reload or stop.
  const loading = running && isolated && !ready && !error;
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (!loading) {
      setTimedOut(false);
      return undefined;
    }
    const timer = setTimeout(() => setTimedOut(true), 10000);
    return () => clearTimeout(timer);
  }, [loading]);

  const pillState = missing
    ? 'unavailable'
    : !app
      ? null
      : !app.supported
        ? 'unsupported'
        : openingId === id || loading
          ? 'starting'
          : app.running && running
            ? 'running'
            : app.installed
              ? 'stopped'
              : null;

  const canStop = Boolean(app?.running && isProcessApp(app));

  // The frame's own box, and how much of it the browser is not showing. Host
  // offsets are in the host's coordinate space, so they are converted here
  // rather than handed to the app to reinterpret.
  function viewportContext() {
    const box = mode === 'seamless' ? exitControl.current?.getBoundingClientRect() : null;
    const frameBox = frame.current?.getBoundingClientRect();
    const state = view;
    const visible = visibleRect(state);
    const usable = frameBox ? intersectRect(frameBox, visible) : null;
    return {
      installationId: session?.installationId,
      protocol: 1,
      capabilities: session?.capabilities || [],
      unavailableCapabilities: session?.unavailableCapabilities || [],
      theme: document.documentElement.dataset.theme || 'dark',
      locale: navigator.language,
      view: { surface, chrome: mode },
      viewport: {
        width: frame.current?.clientWidth || innerWidth,
        height: frame.current?.clientHeight || innerHeight,
        visualHeight: usable ? usable.height : state.height || innerHeight,
        insets: frameBox
          ? occlusionOf(frameBox, visible)
          : { top: 0, right: 0, bottom: 0, left: 0 },
        hostControl: box
          ? {
              x: box.x - (frameBox?.x || 0),
              y: box.y - (frameBox?.y || 0),
              width: box.width,
              height: box.height,
            }
          : null,
      },
    };
  }
  contextRef.current = viewportContext;

  useEffect(() => {
    const warn = (event) => {
      if (dirtyRef.current.dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, []);
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector('button')?.focus();
    const dismiss = (event) => {
      if (event.type === 'keydown' && event.key === 'Escape') {
        setMenu(false);
        menuButton.current?.focus();
      }
      if (event.type === 'pointerdown' && !exitControl.current?.contains(event.target))
        setMenu(false);
    };
    addEventListener('keydown', dismiss);
    addEventListener('pointerdown', dismiss);
    return () => {
      removeEventListener('keydown', dismiss);
      removeEventListener('pointerdown', dismiss);
    };
  }, [menu]);

  const toggleCompact = () => {
    writeLocal(`vela.chrome.${id}`, compact ? 'seamless' : 'compact');
    setCompact(!compact);
    setMenu(false);
  };
  const saveAndLeave = async () => {
    setSaving(true);
    setSaveError('');
    try {
      await save();
      leave();
    } catch (failure) {
      setSaveError(failure.message);
    } finally {
      setSaving(false);
    }
  };
  const titleBar = (
    <AppTitleBar
      app={app}
      state={pillState}
      loading={loading}
      appearance={appearance}
      tabs={tabs}
      onLeaveBar={() => frame.current?.focus()}
      onClose={requestLeave}
      pinned={pinned.includes(id)}
      onPin={() => pinApp(id)}
      onUnpin={() => unpinApp(id)}
      canAddWidget={Boolean(firstWidget(app))}
      onAddWidget={() => addAppWidgetToDesk(app, pushToast, selectedId)}
      onAppSettings={app?.installed ? () => setSettingsOpen(true) : undefined}
      onHideBar={requestedMode === 'seamless' && !missing ? toggleCompact : undefined}
      onReload={retry}
      onOpenNewTab={() => openExternal(`/apps/${id}/`)}
      canStop={canStop}
      onStop={() => runAction(id, 'stop')}
    />
  );
  const content = (
    <div className={`appview appview-${mode}${hosted ? ' appview-hosted' : ''}`}>
      {mode === 'seamless' && (
        <div className="appview-exit" ref={exitControl}>
          <Button
            ref={menuButton}
            className="appview-exit-button"
            aria-label="Vela app menu"
            aria-expanded={menu}
            aria-controls="vela-app-menu"
            onClick={() => setMenu(!menu)}
          >
            Vela <span aria-hidden="true">⌄</span>
          </Button>
          {menu && (
            <div id="vela-app-menu" className="appview-menu" ref={menuRef}>
              <strong>{app?.name || 'App'}</strong>
              <button onClick={requestLeave}>Return to apps</button>
              <button onClick={requestLeave}>Close app view</button>
              <button onClick={toggleCompact}>Show compact bar</button>
              <button
                onClick={() => {
                  setMenu(false);
                  if (pinned.includes(id)) unpinApp(id);
                  else pinApp(id);
                }}
              >
                {pinned.includes(id) ? 'Unpin from rail' : 'Pin to rail'}
              </button>
              {firstWidget(app) && (
                <button
                  onClick={() => {
                    setMenu(false);
                    addAppWidgetToDesk(app, pushToast, selectedId);
                  }}
                >
                  Add widget to desk
                </button>
              )}
              {app?.installed && (
                <button
                  onClick={() => {
                    setMenu(false);
                    setSettingsOpen(true);
                  }}
                >
                  App settings
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {apps === null && (
        <div className="appview-interstitial">
          <p>Loading app…</p>
        </div>
      )}
      {app?.installed && <AppDataMigration app={app} />}
      {app?.installed && <AppConnection app={app} setupOnly />}
      {app?.installed && <PermissionNotice app={app} onReview={() => setSettingsOpen(true)} />}
      {apps !== null && !app && (
        <div className="appview-interstitial">
          <h2>App unavailable</h2>
          <p>This app is not on this computer.</p>
          <Link className="btn btn-primary" to="/library">
            Open the Marketplace
          </Link>
          <Button onClick={requestLeave}>Back</Button>
        </div>
      )}
      {app && !app.installed && (
        <div className="appview-interstitial">
          <AppIcon app={app} size={64} />
          <h2>{app.name}</h2>
          <p>Install this app to open its workspace.</p>
          <Button
            variant="primary"
            disabled={busyIds.has(id)}
            onClick={() => runAction(id, 'install')}
          >
            Install {app.name}
          </Button>
        </div>
      )}
      {app?.installed && !app.running && isProcessApp(app) && (
        <div className="appview-interstitial">
          <h2>{app.name} is not running</h2>
          <p>Opening it starts {app.name} on this computer.</p>
          <Button
            variant="primary"
            disabled={busyIds.has(id) || openingId === id}
            onClick={() => openApp(id, { returnTo: returnTo.current })}
          >
            {openingId === id ? `Opening ${app.name}…` : `Open ${app.name}`}
          </Button>
        </div>
      )}
      {app?.installed && surface === 'external' && (
        <div className="appview-interstitial">
          <h2>{app.name}</h2>
          <p>This app opens its own website.</p>
          <a className="btn" href={summary.view.url} target="_blank" rel="noopener noreferrer">
            Open {app.name}
          </a>
        </div>
      )}
      {app?.installed && surface === 'none' && (
        <div className="appview-interstitial">
          <h2>{app.name}</h2>
          <p>This app has no visual workspace.</p>
        </div>
      )}
      {loading && (
        <div className="appview-loading" role="status">
          {app && <AppIcon app={app} size={56} />}
          {timedOut ? (
            <>
              <h2>This app did not respond</h2>
              <p>{app?.name} has not finished loading.</p>
              <div className="appview-loading-actions">
                <Button variant="primary" onClick={retry}>
                  Reload
                </Button>
                {canStop && <Button onClick={() => runAction(id, 'stop')}>Stop</Button>}
              </div>
            </>
          ) : (
            <>
              <span className="appview-spinner" aria-hidden="true" />
              <p>Opening {app?.name}…</p>
            </>
          )}
        </div>
      )}
      {error && (
        <div className="appview-failure" role="alert">
          <h2>Couldn’t open the app</h2>
          <p>{error}</p>
          <Button onClick={retry}>Retry</Button>
          <Button onClick={requestLeave}>Return to apps</Button>
        </div>
      )}
      {running && (!isolated || session) && (
        <iframe
          key={session?.token || app.url}
          ref={frame}
          className="appview-frame"
          src={app.url}
          title={app.name}
          sandbox={isolated ? 'allow-scripts' : undefined}
          referrerPolicy="no-referrer"
          onLoad={(event) => {
            if (isolated && event.currentTarget.dataset.loaded) {
              disconnect();
              setError('The app navigated away from its workspace. Reopen it to reconnect.');
            }
            event.currentTarget.dataset.loaded = 'true';
          }}
          onError={() =>
            setError('The app could not load. Your Vela controls are still available.')
          }
        />
      )}
      <Dialog
        open={confirmLeave || blocker.state === 'blocked'}
        pending={saving}
        initialFocusRef={cancelButton}
        returnFocusRef={menuButton}
        className="appview-dialog"
        aria-labelledby="unsaved-title"
        onClose={() => {
          setConfirmLeave(false);
          if (blocker.state === 'blocked') blocker.reset();
        }}
      >
        <h2 id="unsaved-title">Save changes before leaving?</h2>
        <p>{app?.name || 'This app'} has unsaved work.</p>
        {saveError && <p role="alert">{saveError}</p>}
        <div className="appview-dialog-actions">
          {dirty.canSave && (
            <Button variant="primary" disabled={saving} onClick={saveAndLeave}>
              {saving ? 'Saving…' : 'Save and leave'}
            </Button>
          )}
          <Button disabled={saving} onClick={leave}>
            Discard and leave
          </Button>
          <Button
            ref={cancelButton}

            disabled={saving}
            onClick={() => {
              setConfirmLeave(false);
              if (blocker.state === 'blocked') blocker.reset();
            }}
          >
            Cancel
          </Button>
        </div>
      </Dialog>
      {settingsOpen && app?.installed && (
        <AppSettingsDrawer app={app} onClose={() => setSettingsOpen(false)} />
      )}
    </div>
  );
  if (!hosted) return content;
  // The rail already names and selects the open app, and the bar above it is the
  // one its window has. The rail stays on screen at phone widths, so switching
  // apps is one tap away while the app's own panes change beneath. A seamless
  // app asked to show the bar can hide it again from the app menu.
  return (
    <Shell>
      <div className={`workspace-main app-workspace app-workspace-${mode}`}>
        {titleBar}
        <main className="workspace-content workspace-content-fixed">{content}</main>
      </div>
    </Shell>
  );
}
