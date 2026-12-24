import { KeyValue as CacaoKeyValue } from '@cacao/ui';

/**
 * Label left, value right. The desk caps each widget at eight rows.
 * Surface documents need every pair, even on a small screen.
 *
 * The plainest thing on the board and the one that carries the most. A row may
 * carry a tone, which tints its value only -- a wrong number should read as
 * wrong without the whole row turning red.
 */
const MAX_ROWS = 8;

export default function KeyValue({ rows = [], uncapped = false, className = '', ...rest }) {
  const shown = uncapped ? rows : rows.slice(0, MAX_ROWS);
  if (shown.length === 0) return null;
  const classes = ['vela-kv', className].filter(Boolean).join(' ');
  return (
    <CacaoKeyValue
      className={classes}
      {...rest}
      rows={shown}
      slots={{ row: 'vela-kv-row', label: 'vela-kv-label', value: 'vela-kv-value' }}
    />
  );
}
