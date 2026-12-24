import { Badge } from '@cacao/ui';

/** A small outlined label: a category, a version, a count. */
export default function Tag({ tone, className = '', children, ...rest }) {
  const classes = ['vela-tag', className].filter(Boolean).join(' ');
  return (
    <Badge className={classes} data-tone={tone} {...rest} dot={false}>
      {children}
    </Badge>
  );
}
