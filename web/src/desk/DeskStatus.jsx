// The line in the desk's bottom corner: is there room, is there a copy, and who
// can reach this computer.
//
// Those are the three things about the computer underneath worth knowing without
// looking for them. What is running is on the rail and in All apps, and what
// needs somebody is on the Today card and in the bell, so neither is said again.
//
// It draws only what it actually has. A server that cannot report its disks
// shows no storage rather than a dash, and an empty line does not render.
import { useCallback } from 'react';
import { ClockCounterClockwise, HardDrives, LockSimple } from '@phosphor-icons/react';
import { api } from '../api.js';
import { useResource } from '../hooks/useResource.js';
import { backedUp, formatBytes } from './metrics.js';

// How this server can be reached, in the words the desk uses for it. `local`
// is the default and the quietest thing Vela can be.
const REACH = {
  local: 'This computer only',
  lan: 'This network only',
  https: 'Secure connection',
};

export default function DeskStatus() {
  const loadMetrics = useCallback((options) => api.systemMetrics(options), []);
  const { data: metrics } = useResource(loadMetrics, { intervalMs: 30000 });
  const loadBackups = useCallback((options) => api.backupStats(options), []);
  const { data: backups } = useResource(loadBackups, { intervalMs: 60000 });

  // The volume Vela's own data sits on, which is the one that filling up stops
  // Vela working.
  const disk = (metrics?.disks || []).find((entry) => entry.reachable && entry.total);

  const parts = [
    disk && {
      id: 'storage',
      icon: HardDrives,
      // The room left, not what is taken: on a disk that is nearly full, what is
      // taken rounds to the whole of it.
      text: `${formatBytes(disk.free)} free of ${formatBytes(disk.total)}`,
    },
    backups && { id: 'backup', icon: ClockCounterClockwise, text: backedUp(backups.lastSuccessAt) },
    REACH[metrics?.network?.mode] && {
      id: 'reach',
      icon: LockSimple,
      text: REACH[metrics.network.mode],
    },
  ].filter(Boolean);

  if (!parts.length) return null;
  return (
    <div className="desk-statusbar" role="group" aria-label="This server">
      {parts.map(({ id, icon: Icon, text }) => (
        <span key={id} className="desk-statusbar-part">
          <Icon size={16} aria-hidden="true" />
          {text}
        </span>
      ))}
    </div>
  );
}
