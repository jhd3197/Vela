import { Dialog as CacaoDialog } from '@cacao/ui/dialog';
import { createPortal } from 'react-dom';

// Keep overlays outside the desk's clipped windows. The host owns the
// portal and styling, while Cacao manages the native dialog lifecycle.
export default function Dialog({ className = 'modal-dialog', ...props }) {
  return createPortal(<CacaoDialog {...props} className={className} />, document.body);
}
