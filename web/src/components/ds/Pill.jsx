import { Badge } from '@cacao/ui';
/**
 * A dot and a word, tinted by what it means.
 *
 * Origin: ServerKit `frontend/src/components/ds/Pill.jsx` (MIT, same owner).
 * The tone is a data attribute rather than a lookup in JavaScript, so the
 * stylesheet owns the colour and nothing has to import a palette.
 */
export default function Pill({ tone, dot = true, className = '', children, ...rest }) {
  const classes = ['vela-pill', className].filter(Boolean).join(' ');
  return (
    <Badge dot={dot} dotClassName="vela-pill-dot" className={classes} data-tone={tone} {...rest}>
      {children}
    </Badge>
  );
}
