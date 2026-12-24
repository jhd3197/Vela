import { Meter as CacaoMeter } from '@cacao/ui';

/**
 * A labelled bar. `percent` is clamped rather than trusted: a widget fed a
 * malformed summary should draw a full bar, not a fill that runs off its track.
 */
export default function Meter({ percent, label, detail, tone, className = '', ...rest }) {
  const ratio = Math.max(0, Math.min(100, Number(percent) || 0));
  const classes = ['vela-meter', className].filter(Boolean).join(' ');
  return (
    <CacaoMeter
      className={classes}
      data-tone={tone}
      {...rest}
      percent={ratio}
      roundValue
      label={label || 'Progress'}
      slots={{ track: 'vela-meter-track', fill: 'vela-meter-fill' }}
      header={
        (label || detail) && (
          <div className="vela-meter-head">
            {label ? <span className="vela-meter-label">{label}</span> : null}
            {detail ? <span className="vela-meter-detail">{detail}</span> : null}
          </div>
        )
      }
    />
  );
}
