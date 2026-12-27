import { useState } from 'react';
import { ID_MARKS } from '../appArtworkKey.js';
import { tileColor, tileTones } from '../appTint.js';
import { appArtwork } from './appArtwork.jsx';

// The app tile: the app's own colour, solid, with a white mark on it. That is
// what the icons apps ship look like, so one Vela draws for an app without an
// icon, and for Vela's own tools, belongs in the same row. The silhouette comes
// from the app's own artwork, so two apps are told apart by shape first and hue
// second — both still legible at rail size. The artwork is decorative,
// so the tile stays hidden from screen readers and every control that uses it
// keeps its own accessible name.
export default function AppIcon({ app, size = 44, plain, badge }) {
  const [failedIcon, setFailedIcon] = useState(null);
  const art = appArtwork(app);
  const Glyph = app?.glyph || null;
  const mark = Math.round(size * art.scale);
  // An unreadable colour falls back to the neutral tile rather than a tile
  // with no ground at all.
  const tones = plain ? null : tileTones(tileColor(app));
  const isPlain = Boolean(plain) || !tones;
  const style = {
    width: size,
    height: size,
    borderRadius: Math.max(5, size * 0.28),
  };
  // A badge is a count an app puts on its own icon. It is three characters at
  // most, so it is drawn rather than truncated, and it stays out of the
  // accessibility tree here: every control that uses an icon already builds its
  // own name, and that is where the count belongs so it is read once.
  const count = typeof badge === 'string' ? badge.trim().slice(0, 3) : '';
  if (tones) {
    style['--tile'] = tones.tile;
    style['--tile-ink'] = tones.ink;
  }

  const countBadge = count ? (
    <span className="appicon-badge" style={{ fontSize: Math.max(9, Math.round(size * 0.2)) }}>
      {count}
    </span>
  ) : null;

  // Keep reviewed tile marks consistent with catalog listings. Other packages
  // and companions can supply their own checked PNG through the server.
  if (app?.iconUrl && !ID_MARKS.has(app.id) && app.iconUrl !== failedIcon && !plain) {
    return (
      <span className="appicon appicon-image" style={style} aria-hidden="true">
        {countBadge}
        <img
          key={app.iconUrl}
          onError={() => setFailedIcon(app.iconUrl)}
          src={app.iconUrl}
          alt=""
          width={size}
          height={size}
          draggable="false"
        />
      </span>
    );
  }

  return (
    <span className={`appicon${isPlain ? ' appicon-plain' : ''}`} style={style} aria-hidden="true">
      {countBadge}
      {Glyph ? (
        <Glyph size={mark} weight="fill" />
      ) : (
        <svg
          viewBox="0 0 96 96"
          width={mark}
          height={mark}
          focusable="false"
          className={art.monogram ? 'appicon-monogram' : undefined}
        >
          {art.draw}
        </svg>
      )}
    </span>
  );
}
