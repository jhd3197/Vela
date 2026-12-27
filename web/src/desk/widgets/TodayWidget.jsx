// Today: the date, what the apps say about the day, and what needs you.
//
// The top bar already has the time, so this is the rest of what somebody looks
// up from their work for. The lines are what apps published about today; see
// `dayLines` for which. The last row is the one thing in amber: whatever is
// asking for a person first. The bell keeps the whole list.
import { Link } from 'react-router-dom';
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Sun,
} from '@phosphor-icons/react';
import AppIcon from '../../components/AppIcon.jsx';
import Button from '../../components/ui/Button.jsx';
import useOpenApp from '../../desktops/useOpenApp.js';
import { statusDotState } from '../../operations/status.js';
import { useApps } from '../../store.jsx';
import { useDeskData } from '../DeskDataProvider.jsx';
import { linesThatFit } from '../grid/size.js';
import { dayLines } from '../summaries.js';
import { useDeskTick } from '../tick.js';
import useNeedsYou from '../useNeedsYou.js';

// What the card spends before its first line, and what the row in amber takes
// from the end. In step with `.desk-today` in `_desk.scss`.
const HEAD = 92;
const NEEDS = 62;
const LINE = 40;

// The server describes the sky in words from one fixed table (`WMO` in
// `vela/weather.py`). First match wins, so "snow showers" is snow.
const SKY = [
  [/thunder/, CloudLightning],
  [/snow/, CloudSnow],
  [/fog/, CloudFog],
  [/rain|drizzle|showers/, CloudRain],
  [/overcast/, Cloud],
  [/cloud|mostly clear/, CloudSun],
  [/clear/, Sun],
];

function Weather({ weather }) {
  if (typeof weather?.temperature !== 'number') return null;
  const sky = weather.description || '';
  const Icon = SKY.find(([word]) => word.test(sky))?.[1];
  return (
    <p className="desk-today-weather">
      <span className="desk-today-degrees">
        {Icon ? <Icon size={24} aria-hidden="true" /> : null}
        {`${weather.temperature} ${weather.unit || '°C'}`}
      </span>
      {sky ? <span className="desk-today-sky">{sky}</span> : null}
    </p>
  );
}

function NeedsRow({ item, more }) {
  return (
    <div className="desk-needs">
      {item.app ? (
        <AppIcon app={item.app} size={22} />
      ) : (
        <span className="vela-row-dot" data-state={statusDotState(item.operation?.status)} />
      )}
      <p className="desk-needs-text">
        {/* An app says what it needs; its tile says which app it is. */}
        <span className="sr-only">{`${item.name} needs you: `}</span>
        {item.operation ? item.name : item.text}
        {more > 0 ? <span className="desk-needs-more">{`and ${more} more`}</span> : null}
      </p>
      {item.later ? (
        <Button size="small" variant="ghost" onClick={item.later}>
          Later
        </Button>
      ) : null}
      {item.operation ? (
        <Link className="btn btn-small" to={item.operation.href}>
          Open
        </Link>
      ) : (
        <Button size="small" onClick={item.open} disabled={!item.open}>
          Open
        </Button>
      )}
    </div>
  );
}

export default function TodayWidget({ widget, ctx }) {
  const { apps } = useApps();
  const openApp = useOpenApp();
  const { data } = useDeskData('appWidgets');
  const { items } = useNeedsYou();
  // The date is worked out while drawing, so it only has to be drawn again.
  useDeskTick(60000);

  const now = new Date();
  const rows = widget?.h || 2;
  const room = linesThatFit(rows, ctx, {
    taken: HEAD + (items.length ? NEEDS : 0),
    line: LINE,
  });
  // One row is the date and nothing else, with room for the row in amber.
  const lines = rows > 1 ? dayLines(data?.widgets, { shown: ctx?.shown }).slice(0, room) : [];

  return (
    <div className="desk-today" data-short={rows === 1 ? '' : undefined}>
      <div className="desk-today-head">
        <h2 className="desk-today-date">
          <span className="desk-today-weekday">
            {now.toLocaleDateString(undefined, { weekday: 'long' })}
          </span>{' '}
          <span className="desk-today-day">
            {now.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}
          </span>
        </h2>
        <Weather weather={ctx?.weather} />
      </div>
      {lines.length > 0 ? (
        <ul className="desk-day">
          {lines.map((line) => {
            const app = (apps || []).find((item) => item.id === line.appId);
            return (
              <li key={line.key}>
                <button
                  type="button"
                  className="desk-line"
                  onClick={() => openApp(line.appId, { returnTo: '/' })}
                >
                  <AppIcon app={app || { id: line.appId }} size={22} />
                  <span className="desk-line-label">{line.label}</span>
                  {line.detail ? <span className="desk-line-detail">{line.detail}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {items.length > 0 ? <NeedsRow item={items[0]} more={items.length - 1} /> : null}
    </div>
  );
}
