import { useCallback, useMemo, useState } from 'react';
import { usePolling } from './tick.js';

const idle = { data: null, error: null, loaded: false };

/**
 * One thing the desk reads, kept fresh while somebody is looking:
 * `{ data, error, loaded, refresh }`. `load` has to be stable.
 */
export function useSource(load, intervalMs) {
  const [state, setState] = useState(idle);
  const run = useCallback(async () => {
    try {
      const data = await load();
      setState({ data, error: null, loaded: true });
    } catch (error) {
      // Keep the last good reading on screen and mark it failed, rather than
      // blanking a widget because one poll did not come back.
      setState((previous) => ({ ...previous, error, loaded: true }));
    }
  }, [load]);
  const refresh = usePolling(run, intervalMs);
  return useMemo(() => ({ ...state, refresh }), [state, refresh]);
}
