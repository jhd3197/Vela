// What is asking for you, in one list.
//
// Two kinds of thing, both of them things that actually said something: an app
// that published a summary with `attention: true`, and whatever the engine is
// doing that is waiting on a person — a failed health check, a run stopped at
// an approval gate, an agent desktop with a question, an update to install.
// The Today card, the Needs you widget and the bell all read it here, so they
// cannot disagree about it.
//
// Vela never decides on an app's behalf that something is wrong.
import { useCallback, useMemo } from 'react';
import { api } from '../api.js';
import useOpenApp from '../desktops/useOpenApp.js';
import { useOperationsContext } from '../operations/OperationsProvider.jsx';
import { statusLabel } from '../operations/status.js';
import { useApps } from '../store.jsx';
import { useAppSummaries } from './AppSummariesProvider.jsx';
import { flagged } from './summaries.js';

/**
 * `{ items, loaded }`. Each item is `{ key, name, text, app, entry, operation,
 * open, later }`: `text` is what it says and `name` is who says it. An app's
 * item has `open` and `later`; an operation's has `operation.href` instead.
 */
export default function useNeedsYou() {
  const { apps, pushToast } = useApps();
  const { data, loaded } = useAppSummaries();
  const { needsAttention } = useOperationsContext();
  const openApp = useOpenApp();

  // Later puts one item aside for eight hours. It is a server-side setting, so
  // the list is asked again rather than the row hidden here: what the desk
  // shows and what the rail's dot reads then cannot disagree.
  const later = useCallback(
    async (entry) => {
      try {
        await api.snoozeWidget(entry.appId, entry.id);
        dispatchEvent(new Event('vela:widgets-changed'));
      } catch (error) {
        pushToast?.(error.message || 'Could not put that aside.', 'error');
      }
    },
    [pushToast],
  );

  const items = useMemo(
    () => [
      ...flagged(data?.widgets).map((entry) => {
        const app = (apps || []).find((item) => item.id === entry.appId) || null;
        return {
          key: entry.appId,
          name: entry.appName || app?.name || entry.appId,
          text: entry.summary.caption || entry.name,
          app,
          entry,
          open: app ? () => openApp(app.id, { returnTo: '/' }) : null,
          later: () => later(entry),
        };
      }),
      ...needsAttention.map((operation) => ({
        key: operation.key,
        name: operation.title,
        text: operation.subtitle || statusLabel(operation.status),
        operation,
      })),
    ],
    [data, apps, needsAttention, openApp, later],
  );
  return { items, loaded };
}
