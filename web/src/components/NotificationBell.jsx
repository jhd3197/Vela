import { useResource } from '../hooks/useResource.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSettingsPopup } from './SettingsProvider.jsx';
import { Bell, ChartBar, Flask, PaperPlaneTilt, WarningCircle } from '@phosphor-icons/react';
import { api, relTime } from '../api.js';
import useNeedsYou from '../desk/useNeedsYou.js';
import OperationsList from '../operations/OperationsList.jsx';
import { readLocal, writeLocal } from '../storage.js';
import AppIcon from './AppIcon.jsx';
import Button from './ui/Button.jsx';

const POLL_INTERVAL = 30000;
const SEEN_KEY = 'vela-notifications-seen';
const MAX_ITEMS = 15;

const KIND_META = {
  publish: { icon: PaperPlaneTilt, label: 'Sent to phone' },
  test: { icon: Flask, label: 'Test' },
  digest: { icon: ChartBar, label: 'Digest' },
  status_alert: { icon: WarningCircle, label: 'Status alert' },
};

const getSeenAt = () => readLocal(SEEN_KEY, '');

// One app that asked for somebody: what it said, and the two things to do about
// it. Opening it closes the panel, because the answer is in the app.
function AppAsking({ item, onOpen }) {
  return (
    <li className="notif-app">
      {item.app ? <AppIcon app={item.app} size={32} /> : null}
      <span className="notif-item-text">
        <span className="notif-item-title">{item.text}</span>
        <span className="notif-item-sub">{item.name}</span>
      </span>
      <span className="notif-app-actions">
        <Button size="small" variant="ghost" onClick={item.later}>
          Later
        </Button>
        {item.open ? (
          <Button
            size="small"
            onClick={() => {
              onOpen();
              item.open();
            }}
          >
            Open
          </Button>
        ) : null}
      </span>
    </li>
  );
}

// Live notification bell: the hub's recent-events feed, badged for anything
// newer than the last time the panel was opened, and, above it, whatever is
// waiting on a person right now, from the one list the desk also reads. An
// event is something that happened; what needs somebody has not finished, and
// that is what a badge is actually for.
export default function NotificationBell() {
  const { openSettings } = useSettingsPopup();
  const { items: needs } = useNeedsYou();
  const asking = needs.filter((item) => !item.operation);
  const waiting = needs.filter((item) => item.operation).map((item) => item.operation);
  const { data } = useResource(api.getNotifications, { intervalMs: POLL_INTERVAL });
  const items = data?.notifications ?? null;
  const [open, setOpen] = useState(false);
  const [seenAt, setSeenAt] = useState(getSeenAt);
  const boxRef = useRef(null);

  useEffect(() => {
    const onClickAway = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onClickAway);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onClickAway);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const unseen = useMemo(() => {
    if (!items) return 0;
    const seen = Date.parse(seenAt) || 0;
    return items.filter((n) => (Date.parse(n.timestamp) || 0) > seen).length;
  }, [items, seenAt]);
  // Opening the panel marks the events as seen; it does not answer anything,
  // so what needs a person keeps counting until it is dealt with.
  const unread = unseen + needs.length;

  const toggle = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        // Opening the panel marks everything currently listed as seen.
        const now = new Date().toISOString();
        // Private mode etc. — the badge just resets for this session.
        writeLocal(SEEN_KEY, now);
        setSeenAt(now);
      }
      return next;
    });
  };

  return (
    <div className="notif-wrap" ref={boxRef}>
      <button
        className="icon-btn"
        aria-label={unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'}
        title="Notifications"
        aria-expanded={open}
        onClick={toggle}
      >
        <Bell size={19} aria-hidden="true" />
        {unread > 0 && <span className="notif-badge" />}
      </button>
      {open && (
        <div className="notif-pop" role="dialog" aria-label="Notifications">
          {needs.length > 0 && (
            <div className="notif-attention">
              <h2 className="notif-section">Needs you</h2>
              {asking.length > 0 && (
                <ul className="notif-apps">
                  {asking.map((item) => (
                    <AppAsking key={item.key} item={item} onOpen={() => setOpen(false)} />
                  ))}
                </ul>
              )}
              {waiting.length > 0 && <OperationsList operations={waiting} />}
            </div>
          )}
          {items?.length > 0 && (
            <>
              <h2 className="notif-section">Notifications</h2>
              <ul className="notif-list">
                {items.slice(0, MAX_ITEMS).map((n, i) => {
                  const meta = KIND_META[n.kind] || { icon: Bell, label: n.kind || 'Event' };
                  const Icon = meta.icon;
                  return (
                    <li key={`${n.timestamp}-${i}`} className="notif-item">
                      <span className="notif-item-icon">
                        <Icon size={14} />
                      </span>
                      <span className="notif-item-text">
                        <span className="notif-item-title">{n.title}</span>
                        <span className="notif-item-sub">
                          {meta.label} · {relTime(n.timestamp)}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {!items?.length && needs.length === 0 && (
            <p className="notif-empty">{items ? 'Nothing right now.' : 'Checking…'}</p>
          )}
          <button
            type="button"
            className="notif-foot"
            onClick={() => {
              setOpen(false);
              openSettings('notifications');
            }}
          >
            Notification settings
          </button>
        </div>
      )}
    </div>
  );
}
