import Button from '../components/ui/Button.jsx';
// A surface window: a screen described as data, fetched by the hub through
// the owning app's http connection and drawn with Vela's own components.
//
// Two ways to look at one surface. Desktop mode polls the document and
// renders it with `SurfaceView`; screen mode polls a picture of it. Auto
// picks from what the producer's capabilities say. Nothing app-supplied
// executes either way — the document is data and the picture is a picture.
import { useEffect, useRef, useState } from 'react';
import SegControl from '../components/ds/SegControl.jsx';
import SurfaceView from '../components/SurfaceView.jsx';
import { WidgetBoundary } from '../desk/widgets/primitives.jsx';
import { useDesktops } from './DesktopsProvider.jsx';
import { desktopsApi } from './desktopsApi.js';

/** A picture a second, and never more than one request in the air. */
const FRAME_MS = 1000;

/** The document poll when the surface does not name its own floor. */
const DEFAULT_POLL_MS = 4000;

const MODES = [
  { value: 'auto', label: 'Auto' },
  { value: 'screen', label: 'Screen' },
  { value: 'desktop', label: 'Desktop' },
];

/** What the capabilities answer says about taking pictures. Both shapes the
 *  producers use count: `capability: 'none'`, and `screenshot: false`. */
function screenshotCapable(caps) {
  if (!caps) return null;
  if (caps.capability === 'none' || caps.screenshot === false) return false;
  return true;
}

export default function SurfaceWindow({ view, desktopId, hidden = false }) {
  if (!view.available) {
    return (
      <div className="window-state" role="status">
        <p>
          {view.unavailableReason === 'reinstalled'
            ? 'This app was reinstalled. Open the surface again to use this window.'
            : 'This app is no longer installed.'}
        </p>
      </div>
    );
  }

  return (
    <AvailableSurface
      key={desktopId + ':' + view.id}
      view={view}
      desktopId={desktopId}
      paused={hidden || Boolean(view.window?.minimized)}
    />
  );
}

function AvailableSurface({ view, desktopId, paused }) {
  const [mode, setMode] = useState('auto');
  const [caps, setCaps] = useState(null);
  const [probeError, setProbeError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  // Don't contact a producer for a saved window until it is first shown.
  const probe = !paused || Boolean(caps || probeError);

  // Probed once per mount: it drives auto mode and whether Screen is offered.
  useEffect(() => {
    if (!probe) return;
    let cancelled = false;
    setCaps(null);
    setProbeError(null);
    desktopsApi
      .surfaceCapabilities(desktopId, view.id)
      .then((answer) => {
        if (!cancelled) setCaps(answer);
      })
      .catch((problem) => {
        if (!cancelled) setProbeError(problem);
      });
    return () => {
      cancelled = true;
    };
  }, [desktopId, view.id, attempt, probe]);

  const capable = screenshotCapable(caps);
  const effective =
    mode === 'screen' || mode === 'desktop'
      ? mode
      : !caps
        ? null
        : capable === false
          ? 'desktop'
          : 'screen';

  return (
    <div className="surface-window">
      <div className="surface-window-toolbar">
        <SegControl
          label="How to look at this surface"
          options={MODES}
          value={mode}
          onChange={setMode}
        />
        {caps && capable === false ? (
          <span className="surface-window-note">
            {caps.reason || 'This surface cannot send pictures, so it is drawn as a desktop.'}
          </span>
        ) : null}
      </div>
      <div className="surface-window-body">
        {probeError ? (
          <div className="window-state" role="alert">
            <p>{probeError.message}</p>
            <Button type="button" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </Button>
          </div>
        ) : effective === null ? (
          <div className="window-state" role="status">
            <p>Asking what this surface can do…</p>
          </div>
        ) : effective === 'screen' ? (
          <ScreenMode view={view} desktopId={desktopId} paused={paused} />
        ) : (
          <DesktopMode view={view} desktopId={desktopId} paused={paused} />
        )}
      </div>
    </div>
  );
}

// A move, minimize or title change must not restart the polling clock.
function usePollState(paused, title) {
  const current = useRef({ paused, title });
  useEffect(() => {
    current.current = { paused, title };
  }, [paused, title]);
  return current;
}

// Expiry can fall between polls. Age the existing document without fetching
// early or replacing the user's open panels and scroll position.
function SurfaceFreshness({ deadline, failed }) {
  const [expired, setExpired] = useState(() => deadline <= Date.now());
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    let timer;
    function check() {
      const remaining = deadline - Date.now();
      if (remaining <= 0) setExpired(true);
      else timer = setTimeout(check, Math.min(remaining, 2147483647));
    }
    check();
    return () => clearTimeout(timer);
  }, [deadline]);

  if (!failed && !expired) return null;
  return (
    <p className="remote-stale" role="status">
      {failed ? 'Could not refresh. Showing the last update.' : 'This information is out of date.'}
    </p>
  );
}

/** The document, polled and drawn. `refresh.every` is a floor: the window
 *  may poll less often, never more. */
function DesktopMode({ view, desktopId, paused }) {
  const [document_, setDocument] = useState(null);
  const [error, setError] = useState(null);
  const { views } = useDesktops();
  const titled = useRef(null);
  const viewRef = usePollState(paused, view.title);

  useEffect(() => {
    let stopped = false;
    let timer = null;
    let interval = DEFAULT_POLL_MS;
    const tick = async () => {
      if (stopped) return;
      if (!viewRef.current.paused && document.visibilityState === 'visible') {
        try {
          const next = await desktopsApi.surface(desktopId, view.id);
          if (stopped) return;
          setDocument(next);
          setError(null);
          // The surface names its own floor. Never faster than it asked for.
          const every = next?.refresh?.every;
          interval =
            Number.isInteger(every) && every >= 1 && every <= 3600 ? every * 1000 : DEFAULT_POLL_MS;
          // The document's title is the hostname: it becomes the window's
          // title, once, when it differs.
          const title = typeof next?.title === 'string' ? next.title : '';
          if (title && title !== viewRef.current.title && titled.current !== title) {
            titled.current = title;
            desktopsApi
              .updateView(desktopId, view.id, { title })
              .then(() => views?.refresh?.())
              .catch(() => {});
          }
        } catch (problem) {
          if (stopped) return;
          setError(problem);
          // A missing view or installation is permanent. Drop its data.
          if (problem.status === 404) {
            setDocument(null);
            return;
          }
        }
      }
      if (!stopped) timer = setTimeout(tick, interval);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // `views` is read only for the refresh after a title change; depending on
    // it would restart the poll on every window move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktopId, view.id, viewRef]);

  if (error && !document_) {
    return (
      <div className="window-state" role="alert">
        <p>{error.message}</p>
      </div>
    );
  }
  if (!document_) {
    return (
      <div className="window-state" role="status">
        <p>Asking for the surface…</p>
      </div>
    );
  }
  const deadline = typeof document_.expiresAt === 'string' ? Date.parse(document_.expiresAt) : NaN;
  return (
    <>
      <WidgetBoundary widgetType="surface">
        <SurfaceView surface={document_} />
      </WidgetBoundary>
      <SurfaceFreshness key={deadline} deadline={deadline} failed={!!error} />
    </>
  );
}

/** A picture of the surface, once a second, with how old it is once that is
 *  worth saying — the same honesty the agent's remote view shows. */
function ScreenMode({ view, desktopId, paused }) {
  const [frame, setFrame] = useState(null);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const viewRef = usePollState(paused, view.title);

  useEffect(() => {
    let stopped = false;
    let timer = null;
    let inFlight = false;
    const tick = async () => {
      if (stopped) return;
      if (!viewRef.current.paused && document.visibilityState === 'visible' && !inFlight) {
        inFlight = true;
        try {
          const next = await desktopsApi.surfaceFrame(desktopId, view.id);
          if (stopped) return;
          setFrame(next);
          setError(null);
          setNow(Date.now());
        } catch (problem) {
          if (stopped) return;
          setError(problem);
          if (problem.status === 404) {
            setFrame(null);
            return;
          }
        } finally {
          inFlight = false;
        }
      }
      if (!stopped) timer = setTimeout(tick, FRAME_MS);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [desktopId, view.id, viewRef]);

  // The staleness note ages between frames even when the producer's clock
  // does not move.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const captured = frame?.captured_at ? new Date(frame.captured_at).getTime() : 0;
  const stale = captured && now - captured > 2500 ? Math.round((now - captured) / 1000) : 0;

  if (error && !frame) {
    return (
      <div className="window-state" role="alert">
        <p>{error.message}</p>
      </div>
    );
  }
  return (
    <div className="surface-screen">
      {frame ? (
        <img
          className="surface-screen-frame"
          src={`data:image/${frame.format === 'png' ? 'png' : 'jpeg'};base64,${frame.image_base64}`}
          alt=""
          width={frame.width}
          height={frame.height}
          draggable={false}
        />
      ) : (
        <div className="window-state" role="status">
          <p>Waiting for a picture of the surface…</p>
        </div>
      )}
      {stale ? (
        <p className="remote-stale" role="status">
          This picture is {stale} seconds old.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="surface-screen-error">
          {error.message}
        </p>
      ) : null}
    </div>
  );
}
