// Light or dark, wherever it is offered.
//
// The rail, quick settings and Settings all change the same thing, so each
// reads it from the page rather than remembering what it last set: a switch
// that still said "light" after another one went dark would be worse than none.
import { useCallback, useSyncExternalStore } from 'react';
import { api } from '../api.js';
import { setTheme } from '../theme.js';

const current = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

function subscribe(listener) {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

/**
 * `[theme, choose]`. Choosing shows at once and is then saved; if saving fails
 * the page goes back to what the server still holds, and the promise rejects so
 * the caller can say why.
 */
export default function useThemeChoice() {
  const theme = useSyncExternalStore(subscribe, current, () => 'light');
  const choose = useCallback(async (next) => {
    const previous = current();
    setTheme(next);
    try {
      await api.updateSettings({ theme: next });
    } catch (error) {
      setTheme(previous);
      throw error;
    }
  }, []);
  return [theme, choose];
}
