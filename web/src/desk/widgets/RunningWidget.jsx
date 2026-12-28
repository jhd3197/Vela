// What is running right now.
//
// The source is the same `/api/apps` list the rail reads: an app is running
// when the engine says so. Nothing is inferred from a recent visit.
import AppIcon from '../../components/AppIcon.jsx';
import { useApps } from '../../store.jsx';
import useOpenApp from '../../desktops/useOpenApp.js';
import { rowsThatFit } from '../grid/size.js';
import { DeskEmpty, WidgetStatus } from './primitives.jsx';

// The card's edges and heading, and a row with the space under it.
const HEAD = 56;
const ROW = 32;

export default function RunningWidget({ widget, ctx }) {
  const { apps } = useApps();
  const openApp = useOpenApp();
  const running = (apps || [])
    .filter((app) => app.installed && app.running)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  if (apps === null) return <DeskEmpty>Checking what’s running…</DeskEmpty>;
  if (running.length === 0) return <DeskEmpty>Nothing running.</DeskEmpty>;

  return (
    <WidgetStatus
      room={rowsThatFit(running.length, widget?.h || 1, ctx, { taken: HEAD, line: ROW })}
      cells={running.map((app) => ({
        id: app.id,
        name: app.name,
        state: 'ok',
        lead: (
          <button
            type="button"
            className="vela-row-open"
            aria-label={`Open ${app.name}`}
            onClick={() => openApp(app.id, { returnTo: '/' })}
          >
            <AppIcon app={app} size={24} />
          </button>
        ),
      }))}
    />
  );
}
