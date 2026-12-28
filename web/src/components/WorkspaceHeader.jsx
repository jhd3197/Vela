import Button from './ui/Button.jsx';
import { LockSimple, WarningCircle } from '@phosphor-icons/react';
import { useEngine } from '../store.jsx';
import { useDeveloperTools } from '../developer.js';

// Where Vela is served from is a developer fact, so a healthy server says
// nothing at all. A confirmed failure — the engine resource actually errored —
// says so in plain words and offers the retry. A missing or still-loading
// answer is neither an outage nor a success, so it stays silent.
function useServerBadge() {
  const developer = useDeveloperTools();
  const { engine, engineError, engineRefreshing, refreshEngine } = useEngine();

  if (engineError) {
    return (
      <span className="connection-alert" role="alert">
        <WarningCircle size={14} aria-hidden="true" />
        <span>Can’t connect to Vela</span>
        <Button
          type="button"
          size="small"
          disabled={engineRefreshing}
          onClick={() => refreshEngine()}
        >
          {engineRefreshing ? 'Retrying…' : 'Retry'}
        </Button>
      </span>
    );
  }

  if (!developer || !engine) return null;

  return (
    <span className="host-badge host-badge-ok" role="status">
      <LockSimple size={13} aria-hidden="true" />
      <span className="host-badge-name">{window.location.host}</span>
      <span className="sr-only">Server online</span>
    </span>
  );
}

// The contextual header above a workspace. Composition is per route: a leading
// control (panel toggle or back), an optional title block, route actions, then
// the connection state. A page that writes its own heading and has none of
// these gets no header, rather than a bar with nothing in it.
//
// Search and notifications are the top bar's at every width, and navigation is
// the rail's, so a header never repeats either: a second bell on the same
// screen would be a second copy of the same feed.
export default function WorkspaceHeader({ lead, title, subtitle, actions }) {
  const badge = useServerBadge();
  if (!lead && !title && !actions && !badge) return null;
  return (
    <header className="workspace-header">
      {lead}
      {title && (
        <div className="workspace-heading">
          <span className="workspace-title">{title}</span>
          {subtitle && <span className="workspace-subtitle">{subtitle}</span>}
        </div>
      )}
      <div className="workspace-header-side">
        {actions}
        {badge}
      </div>
    </header>
  );
}
