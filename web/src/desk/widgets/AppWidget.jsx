// A widget an app provides.
//
// The app publishes a small JSON summary over the bridge; this renders it with
// host components. No app code runs on the desk, nothing here interprets
// markup, and the owning app is always named — a line on the user's home
// screen should never be anonymous.
import AppIcon from '../../components/AppIcon.jsx';
import Button from '../../components/ui/Button.jsx';
import useOpenApp from '../../desktops/useOpenApp.js';
import { isCompanionApp } from '../../api.js';
import useCompanionAction from '../useCompanionAction.js';
import { useDeskData } from '../DeskDataProvider.jsx';
import { formatRelativeTime } from '../metrics.js';
import { Bars, Card, Sparkline } from '../../components/ds/index.js';
import { DeskEmpty, DeskFailed, WidgetList, WidgetMeter, WidgetStat } from './primitives.jsx';

// A summary older than this reads as "as of …" rather than as the current
// state, even without an `expiresAt`.
const STALE_MS = 60 * 60 * 1000;

function isStale(record) {
  if (!record?.updatedAt) return false;
  const expires = record.summary?.expiresAt ? Date.parse(record.summary.expiresAt) : null;
  if (expires && Date.now() > expires) return true;
  const updated = Date.parse(record.updatedAt);
  return Number.isFinite(updated) && Date.now() - updated > STALE_MS;
}

export function WidgetBody({ layout, summary, size }) {
  // Reject malformed readings here so the next poll can redraw the card.
  // Throwing would leave the entire widget in its error boundary until reload.
  if (layout === 'chart') {
    const { series = [], domain = null } = summary;
    if (!Array.isArray(series) || !series.every(Number.isFinite)) {
      return <DeskFailed subject="chart data" />;
    }
    if (
      domain !== null &&
      (!Array.isArray(domain) ||
        domain.length !== 2 ||
        !domain.every(Number.isFinite) ||
        domain[0] >= domain[1])
    ) {
      return <DeskFailed subject="chart data" />;
    }
    if (series.length < 2) {
      return <DeskEmpty>{summary.caption || 'Nothing to chart yet.'}</DeskEmpty>;
    }
    // Bars need width. At the smallest size the widget is one cell across, so
    // the same series is drawn as a line instead of as a row of slivers.
    const Chart = size === 's' ? Sparkline : Bars;
    return (
      <>
        {summary.value ? (
          <WidgetStat value={summary.value} unit={summary.unit} delta={summary.delta} />
        ) : null}
        <Chart
          series={series}
          domain={domain}
          caption={size === 's' ? undefined : summary.caption}
          label={size === 's' ? summary.caption : undefined}
        />
        {size === 's' && summary.caption ? (
          <p className="vela-stat-caption">{summary.caption}</p>
        ) : null}
      </>
    );
  }
  if (layout === 'keyvalue' || layout === 'list') {
    const { rows = [] } = summary;
    if (
      !Array.isArray(rows) ||
      rows.some(
        (row) =>
          typeof row?.label !== 'string' || (row.detail != null && typeof row.detail !== 'string'),
      )
    ) {
      return <DeskFailed subject="widget rows" />;
    }
    return rows.length ? (
      <WidgetList rows={rows} />
    ) : (
      <DeskEmpty>{summary.caption || 'Nothing to show.'}</DeskEmpty>
    );
  }
  if (layout === 'progress') {
    return (
      <>
        <WidgetMeter
          percent={summary.progress}
          label={summary.value || ''}
          detail={summary.unit || ''}
        />
        {summary.caption ? <p className="vela-stat-caption">{summary.caption}</p> : null}
      </>
    );
  }
  // `stat` and `actions` share the same headline; `actions` adds its buttons
  // below, which the frame renders separately.
  return (
    <WidgetStat
      value={summary.value}
      unit={summary.unit}
      delta={summary.delta}
      caption={summary.caption}
    />
  );
}

export default function AppWidget({ type }) {
  const openApp = useOpenApp();
  const { data, refresh } = useDeskData('appWidgets');
  const { run, running } = useCompanionAction(refresh);
  const app = type?.app;
  const record = (data?.widgets || []).find(
    (entry) => entry.appId === app?.id && entry.id === type?.widgetId,
  );
  const summary = record?.summary;

  if (!app) return <DeskEmpty>This widget is no longer available.</DeskEmpty>;

  const open = () => openApp(app.id, { returnTo: '/' });

  // An action is offered only when the user has actually granted it to this
  // app; an ungranted one is not drawn at all, rather than shown as a control
  // that cannot mean anything. Choosing one opens the app at it: the engine has
  // no host-initiated action path, and the desk does not act for the user.
  const granted = new Set(record?.grantedActions || []);
  const offered = (summary?.actions || []).filter((action) => granted.has(action.action));
  // A companion app's buttons do what they say: the owner reviewed them when
  // connecting it, and it runs on this computer rather than in a frame.
  const companion = isCompanionApp(app);
  const press = (action) => (companion ? run(app, action.action) : open());

  // The same card a widget Vela wrote itself is drawn on, with the app's own
  // icon in the slot a core widget puts a Phosphor glyph in. The app is named
  // in the trailing note rather than in the heading: the heading is what the
  // widget is, which is what the reader came for, and the desk's rule that a
  // line is never anonymous is kept either way.
  return (
    <Card
      plain
      tone={summary?.attention ? 'amber' : 'accent'}
      icon={
        <button
          type="button"
          className="desk-app-open"
          aria-label={`Open ${app.name}`}
          onClick={open}
        >
          <AppIcon app={app} size={20} />
        </button>
      }
      title={type.name}
      meta={
        summary?.attention ? (
          <span className="desk-app-attention" title="Needs you">
            <span className="vela-row-dot" data-state="bad" />
            <span className="desk-app-name">{app.name}</span>
          </span>
        ) : (
          <span className="desk-app-name">{app.name}</span>
        )
      }
      footer={
        type.layout === 'actions' && offered.length
          ? offered.map((action) => (
              <Button
                key={action.action}
                size="small"
                onClick={() => press(action)}
                disabled={running === action.action}
              >
                {action.label}
              </Button>
            ))
          : null
      }
    >
      {summary ? (
        <WidgetBody layout={type.layout} summary={summary} size={type.size} />
      ) : (
        <DeskEmpty>
          {companion ? `Waiting for ${app.name}.` : `Open ${app.name} to update this.`}
        </DeskEmpty>
      )}

      {summary && isStale(record) ? (
        <p className="vela-stat-caption">as of {formatRelativeTime(record.updatedAt)}</p>
      ) : null}
    </Card>
  );
}
