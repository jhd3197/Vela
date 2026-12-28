import { createContext, useContext, useEffect } from 'react';
import { api } from '../api.js';
import { useSource } from './useSource.js';

// What installed apps have published, read once for the whole dashboard.
//
// The rail's dots, the bell, All apps and the desk's cards all read the same
// list, and each of them used to fetch it on a timer of its own. A card that
// was put aside on the desk could keep its dot on the rail for a minute after.
const SummariesContext = createContext(null);

// A summary changes when somebody uses an app, which is a human-scale event.
const INTERVAL_MS = 20000;

const NOTHING = { data: null, error: null, loaded: false, refresh: () => {} };

const load = () => api.appWidgets();

export default function AppSummariesProvider({ children }) {
  const summaries = useSource(load, INTERVAL_MS);
  const { refresh } = summaries;

  // Something in the dashboard changed what an app is asking for, so every
  // reader hears about it now rather than at the next poll.
  useEffect(() => {
    const onChanged = () => refresh();
    addEventListener('vela:widgets-changed', onChanged);
    return () => removeEventListener('vela:widgets-changed', onChanged);
  }, [refresh]);

  return <SummariesContext.Provider value={summaries}>{children}</SummariesContext.Provider>;
}

/**
 * `{ data: { widgets }, error, loaded, refresh }`. Outside a provider, in a
 * fixture or a test, it is an empty list that never loads rather than a throw.
 */
export function useAppSummaries() {
  return useContext(SummariesContext) || NOTHING;
}
