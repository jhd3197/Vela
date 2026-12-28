// An app's own tabs, drawn in the bar of the window it is in.
//
// The app sends names and says which one is showing; the marks, the colours and
// the buttons are the host's (`tabs-contract.js`). Choosing one here only tells
// the app. It is the app that changes what it shows and publishes the new
// current tab, so the bar can never claim a screen the app did not open.
import { useLayoutEffect, useRef } from 'react';
import { tabIcon } from './tab-icons.js';

function Mark({ name, size }) {
  const outline = name ? tabIcon(name) : null;
  if (!outline) return null;
  return (
    <svg
      className="window-tab-mark"
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={outline} />
    </svg>
  );
}

/** `state` is `{ tabs, active, status, action, choose, act }`, or null. */
export default function AppTabs({ name, state, onLeave }) {
  const list = useRef(null);
  const active = state?.active || null;

  // A small window shows part of the row. Keep the current tab in that part,
  // and move only the row: `scrollIntoView` would move whatever is around it.
  useLayoutEffect(() => {
    const row = list.current;
    const tab = row?.querySelector('[aria-current]');
    if (!tab) return;
    const start = tab.offsetLeft;
    const end = start + tab.offsetWidth;
    if (start < row.scrollLeft) row.scrollLeft = start;
    else if (end > row.scrollLeft + row.clientWidth) row.scrollLeft = end - row.clientWidth;
  }, [active]);

  if (!state) return null;
  const { tabs, status, action, choose, act } = state;
  // A press with the pointer hands the keyboard back to the app, whose own
  // shortcuts worked when these tabs were inside it. From the keyboard the
  // focus stays here, so the next tab is one key away.
  const press = (run) => (event) => {
    run();
    if (event.detail > 0) onLeave?.();
  };

  return (
    <>
      {tabs.length ? (
        <nav className="window-tabs" aria-label={name} ref={list}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className="window-tab"
              aria-current={tab.id === active ? 'page' : undefined}
              onClick={press(() => choose(tab.id))}
            >
              <Mark name={tab.icon} size={17} />
              <span className="window-tab-label">{tab.label}</span>
            </button>
          ))}
        </nav>
      ) : null}
      {status ? (
        <span className="window-note" role="status">
          {status}
        </span>
      ) : null}
      {action ? (
        <button
          type="button"
          className="window-control window-action"
          aria-label={`${action.label} (${name})`}
          title={action.label}
          disabled={action.disabled}
          onClick={press(() => act(action.id))}
        >
          {tabIcon(action.icon) ? (
            <Mark name={action.icon} size={16} />
          ) : (
            <span className="window-tab-label">{action.label}</span>
          )}
        </button>
      ) : null}
    </>
  );
}
