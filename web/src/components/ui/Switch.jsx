import { forwardRef } from 'react';
import { Switch as CacaoSwitch } from '@cacao/ui';

// An on/off choice that takes effect at once. Any yes/no setting uses this,
// never a pair of On/Off buttons or a bare checkbox, so every boolean in the
// dashboard looks and answers the same way. Name it with `aria-label` or
// `aria-labelledby`; a setting row passes its title's id.
const Switch = forwardRef(function Switch({ checked, className = '', ...props }, ref) {
  return (
    <CacaoSwitch
      {...props}
      ref={ref}
      checked={checked}
      className={`switch${checked ? ' switch-on' : ''}${className ? ` ${className}` : ''}`}
    />
  );
});

export default Switch;
