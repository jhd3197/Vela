import { forwardRef } from 'react';
import { Button as CacaoButton } from '@cacao/ui';

// Navigation remains a Link. This control always has native button semantics.
const Button = forwardRef(function Button(
  { variant, size, block = false, className = '', ...props },
  ref,
) {
  const classes = [
    'btn',
    variant && `btn-${variant}`,
    size && `btn-${size}`,
    block && 'btn-block',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return <CacaoButton {...props} ref={ref} className={classes} />;
});

export default Button;
