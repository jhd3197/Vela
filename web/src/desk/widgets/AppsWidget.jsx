// Your apps, as a grid of tiles.
//
// One row of it is a strip along the bottom of the desk: the apps that are not
// on the rail, because the rail is right there. Taller, it is every app under a
// heading. Either way it draws whole rows and as many tiles as they hold, and
// the last one leads to the rest, so no app is ever cut in half by the edge.
import { Link } from 'react-router-dom';
import { SquaresFour } from '@phosphor-icons/react';
import AppIcon from '../../components/AppIcon.jsx';
import { useApps } from '../../store.jsx';
import useOpenApp from '../../desktops/useOpenApp.js';
import { linesThatFit } from '../grid/size.js';
import WidgetCard from './WidgetCard.jsx';

// A tile with its name, one without, and what the heading and the card's own
// edges take. In step with `.desk-tiles` in `_desk.scss`.
const TILE = { named: 81, bare: 58 };
const HEAD = 64;

function TileSkeleton() {
  return (
    <span className="desk-tile" aria-hidden="true">
      <span className="skeleton skeleton-icon" />
      <span className="skeleton skeleton-line" />
    </span>
  );
}

export default function AppsWidget({ type, widget, cfg = {}, ctx }) {
  const { apps, pinned, openingId } = useApps();
  const openApp = useOpenApp();
  const strip = (widget?.h || 1) === 1;
  // Two tiles for each column the card is wide, on both boards.
  const across = Math.max(2, (widget?.w || 2) * 2);
  // A widget's own setting wins; otherwise the desk's "Show app names" does.
  const labels = cfg.labels ?? ctx?.desk?.labels !== false;
  const line = labels ? TILE.named : TILE.bare;
  const places = strip ? across : across * linesThatFit(widget.h, ctx, { taken: HEAD, line });

  const installed = (apps || []).filter((app) => app.installed);
  // On the rail already, so after the ones that are not. A phone's rail holds
  // fewer of them, and its desk is where the rest are looked for.
  const onRail = new Set(pinned);
  const ordered = strip
    ? [
        ...installed.filter((app) => !onRail.has(app.id)),
        ...installed.filter((app) => onRail.has(app.id)),
      ]
    : installed;
  // The strip has All apps beside it on the rail. A grid that cannot show
  // everything gives its last place to the way there.
  const more = !strip && ordered.length > places;
  const shown = ordered.slice(0, more ? places - 1 : places);

  const tiles = (
    <div className={`desk-tiles${strip ? ' is-strip' : ''}`} data-across={across}>
      {apps === null ? (
        <>
          <p className="sr-only" role="status">
            Loading apps…
          </p>
          {Array.from({ length: across }, (_, index) => (
            <TileSkeleton key={index} />
          ))}
        </>
      ) : null}
      {shown.map((app) => (
        <button
          key={app.id}
          type="button"
          className="desk-tile"
          disabled={openingId === app.id}
          aria-label={`Open ${app.name}`}
          title={labels ? undefined : app.name}
          // Dragging a tile off this widget and onto bare desk adds that app's
          // own widget where it lands. The board is the only surface that
          // accepts this type, so the drag is inert anywhere else.
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData('application/x-vela-app', app.id);
            event.dataTransfer.setData('text/plain', app.name);
            event.dataTransfer.effectAllowed = 'copy';
          }}
          onClick={() => openApp(app.id, { returnTo: '/' })}
        >
          <AppIcon app={app} size={44} />
          {labels ? <span className="desk-tile-name">{app.name}</span> : null}
        </button>
      ))}
      {more ? (
        <Link to="/apps" className="desk-tile">
          <span className="desk-tile-more" aria-hidden="true">
            <SquaresFour size={22} />
          </span>
          <span className={labels ? 'desk-tile-name' : 'sr-only'}>All apps</span>
        </Link>
      ) : null}
    </div>
  );

  if (apps !== null && installed.length === 0) {
    return (
      <div className="desk-apps-empty">
        <p>Apps you add run here, on your own computer.</p>
        <Link className="btn btn-primary btn-small" to="/library">
          Browse the Marketplace
        </Link>
      </div>
    );
  }
  if (strip) return tiles;
  return (
    <WidgetCard type={type} tone="accent">
      {tiles}
    </WidgetCard>
  );
}
