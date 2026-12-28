// A widget an app provides.
//
// The app publishes a small JSON summary over the bridge; this renders it with
// host components. No app code runs on the desk, nothing here interprets
// markup, and the owning app is always named: a line on the user's home screen
// should never be anonymous. So the app's tile and name head the card, and
// pressing anywhere on it opens the app.
import AppIcon from '../../components/AppIcon.jsx';
import Button from '../../components/ui/Button.jsx';
import useOpenApp from '../../desktops/useOpenApp.js';
import { isCompanionApp } from '../../api.js';
import useCompanionAction from '../useCompanionAction.js';
import { tileColor, toneStyle } from '../../appTint.js';
import { useDeskData } from '../DeskDataProvider.jsx';
import { formatRelativeTime } from '../metrics.js';
import { linesThatFit } from '../grid/size.js';
import { isStale, progressBeside } from '../summaries.js';
import { Bars, Card, Meter, Sparkline } from '../../components/ds/index.js';
import { DeskEmpty, DeskFailed, WidgetList, WidgetMeter, WidgetStat } from './primitives.jsx';

// What a card spends before its first line and after its last, what a line of a
// tall card and of a short one takes, and what the bar above a list does. In
// step with `.desk-app-card` in `_desk.scss`.
const HEAD = 56;
const LINE = { tall: 42, short: 28 };
const BAR = 21;
// Up to here a headline is a number with its unit, and is drawn large. Longer
// than this it is words, and is drawn as a line of text.
const WORDY = 14;

/** Layouts that are a list of lines, which a card has room for some of. */
const LISTS = ['list', 'keyvalue'];

/**
 * What is inside a card. `room` is how many lines there is place for; without
 * it, on a page that scrolls, all of them are drawn.
 */
export function WidgetBody({ layout, summary, size, room }) {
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
      <WidgetList rows={room ? rows.slice(0, room) : rows} kind={layout} />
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

export default function AppWidget({ type, widget, ctx }) {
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

  // A tall card with a list has room to say how far along the app is as well,
  // when the app publishes that too.
  const rows = widget?.h || 1;
  const list = LISTS.includes(type.layout);
  const beside = list && rows > 1 ? progressBeside(data?.widgets, record || {}) : null;
  const room = linesThatFit(rows, ctx, {
    taken: HEAD + (beside ? BAR : 0),
    line: rows > 1 ? LINE.tall : LINE.short,
  });

  const wordy = String(summary?.value ?? '').length > WORDY;

  // The trailing note is what this card is of the app's, or how far along the
  // app is where that is known, and when it was written once that is a while ago.
  const note = [
    beside?.said || (type.name === app.name ? '' : type.name),
    summary && isStale(record) ? `as of ${formatRelativeTime(record.updatedAt)}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Card
      plain
      className={`desk-app-card${rows > 1 ? ' is-tall' : ''}`}
      data-layout={type.layout}
      data-wordy={wordy ? '' : undefined}
      style={toneStyle(tileColor(app))}
      icon={
        // The way in, for a keyboard and for a screen reader. Its press area is
        // stretched over the whole card, so for a pointer the card is the way in.
        <button
          type="button"
          className="desk-app-open"
          aria-label={`Open ${app.name}`}
          onClick={open}
        >
          <AppIcon app={app} size={22} />
        </button>
      }
      title={app.name}
      meta={
        summary?.attention || note ? (
          <span className="desk-app-note">
            {summary?.attention ? (
              <span className="vela-row-dot" data-tone="amber" title="Needs you" />
            ) : null}
            {note}
          </span>
        ) : null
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
      {beside ? (
        <Meter className="desk-app-progress" percent={beside.percent} aria-label={beside.said} />
      ) : null}
      {summary ? (
        <WidgetBody layout={type.layout} summary={summary} size={type.size} room={room} />
      ) : (
        <DeskEmpty>
          {companion ? `Waiting for ${app.name}.` : `Open ${app.name} to update this.`}
        </DeskEmpty>
      )}
    </Card>
  );
}
