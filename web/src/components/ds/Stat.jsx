import { Stat as CacaoStat } from '@cacao/ui';

/**
 * One number with its unit, an optional signed delta and a caption.
 *
 * The delta's tone is the widget's to decide, not the sign's: "storage used, up
 * 4 %" is not good news, and a component that turns every rise green would say
 * it was.
 */
export default function Stat({ value, unit, delta, deltaTone, caption, className = '', ...rest }) {
  const classes = ['vela-stat', className].filter(Boolean).join(' ');
  const empty = value === null || value === undefined || value === '';
  return (
    <CacaoStat
      className={classes}
      {...rest}
      value={empty ? '—' : value}
      unit={!empty && unit ? unit : null}
      delta={delta || null}
      caption={caption || null}
      slots={{
        value: 'vela-stat-value',
        unit: 'vela-stat-unit',
        delta: 'vela-stat-delta',
        deltaProps: { 'data-tone': deltaTone },
        caption: 'vela-stat-caption',
      }}
    />
  );
}
