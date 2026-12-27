// What is asking for you, as a card of its own. The list is `useNeedsYou`, which
// the Today card and the bell read too.
//
// With nothing flagged this says everything is running rather than inventing a
// list of things to check.
import { Link } from 'react-router-dom';
import AppIcon from '../../components/AppIcon.jsx';
import Button from '../../components/ui/Button.jsx';
import { isCompanionApp, relTime } from '../../api.js';
import { statusDotState } from '../../operations/status.js';
import useCompanionAction from '../useCompanionAction.js';
import useNeedsYou from '../useNeedsYou.js';
import { rowsThatFit } from '../grid/size.js';
import { DeskEmpty, WidgetStatus } from './primitives.jsx';

// The card's edges and heading, and a row of two lines with the space under it.
const HEAD = 56;
const ROW = 45;

function appRow(item, { run, running }) {
  const { app, entry, name } = item;
  // Only actions the user has already allowed this app to ask for. As in the
  // app's own widget, the button opens the app: Vela does not run an app's
  // action on its behalf from the desk.
  const granted = new Set(entry.grantedActions || []);
  const offered = (entry.summary?.actions || []).filter((action) => granted.has(action.action));
  return {
    id: item.key,
    name,
    meta: item.text,
    state: 'bad',
    lead: app ? (
      <button
        type="button"
        className="vela-row-open"
        aria-label={`Open ${name}`}
        onClick={item.open}
      >
        <AppIcon app={app} size={24} />
      </button>
    ) : null,
    tail: (
      <>
        {offered.map((action) => (
          <Button
            key={action.action}
            size="small"
            disabled={running === action.action}
            onClick={() => app && (isCompanionApp(app) ? run(app, action.action) : item.open())}
          >
            {action.label}
          </Button>
        ))}
        <Button size="small" variant="ghost" onClick={item.later}>
          Later
        </Button>
      </>
    ),
  };
}

function operationRow({ key, name, text, operation }) {
  return {
    id: key,
    name,
    meta: [text, operation.updatedAt && relTime(operation.updatedAt)].filter(Boolean).join(' · '),
    state: statusDotState(operation.status),
    lead: (
      <Link className="vela-row-open" to={operation.href} aria-label={`Open ${name}`}>
        <span className="vela-row-dot" data-state={statusDotState(operation.status)} />
      </Link>
    ),
  };
}

export default function NeedsYouWidget({ widget, ctx }) {
  const companion = useCompanionAction();
  const { items, loaded } = useNeedsYou();

  if (!loaded && items.length === 0) return <DeskEmpty>Checking…</DeskEmpty>;
  if (items.length === 0) return <DeskEmpty>Everything’s running.</DeskEmpty>;
  return (
    <WidgetStatus
      room={rowsThatFit(items.length, widget?.h || 1, ctx, { taken: HEAD, line: ROW })}
      cells={items.map((item) => (item.operation ? operationRow(item) : appRow(item, companion)))}
    />
  );
}
