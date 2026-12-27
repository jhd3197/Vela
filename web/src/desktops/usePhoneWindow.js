// On a phone, the one window it shows.
import { PHONE } from '../breakpoints.js';
import useMediaQuery from '../hooks/useMediaQuery.js';
import { useDesktops } from './DesktopsProvider.jsx';
import { phoneView } from './window-state.js';

/**
 * `{ phone, shown }`. `shown` is a window or null, and null on any screen wide
 * enough to have windows beside each other. See `phoneView` for the rule.
 */
export default function usePhoneWindow() {
  const phone = useMediaQuery(PHONE);
  const { views, selected } = useDesktops();
  return { phone, shown: phone ? phoneView(views.ordered, views.went, selected?.kind) : null };
}
