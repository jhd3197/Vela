// Reading what apps have published.
//
// An app publishes a small summary for each widget it declares. The desk's
// cards, the rail's dots, the bell and All apps each read something out of the
// same list, and what they read is worked out here, so no two of them can
// disagree about it. No React and no DOM, so the rules can be checked without a
// browser.

// How long a summary is taken as current when its app did not say.
const STALE_MS = 60 * 60 * 1000;

/**
 * Is this older than it can be trusted to be?
 *
 * An app that says how long its summary holds is taken at its word: a list of
 * what is due today is right until midnight however long ago it was written,
 * because the app publishes again when the list changes.
 */
export function isStale(entry, now = Date.now()) {
  if (!entry?.updatedAt) return false;
  const until = Date.parse(entry.summary?.expiresAt || '');
  if (Number.isFinite(until)) return now > until;
  const updated = Date.parse(entry.updatedAt);
  return Number.isFinite(updated) && now - updated > STALE_MS;
}

/**
 * The apps asking for somebody, one entry each: two flagged widgets of the same
 * app are one thing needing attention. What was put aside is left out until it
 * is due.
 */
export function flagged(widgets) {
  const seen = new Set();
  return (widgets || []).filter((entry) => {
    if (!entry?.summary?.attention || entry.snoozedUntil || seen.has(entry.appId)) return false;
    seen.add(entry.appId);
    return true;
  });
}

const rowsOf = (summary) =>
  Array.isArray(summary?.rows) ? summary.rows.filter((row) => typeof row?.label === 'string') : [];

/** One app's `today`, in one line: the first thing and how many more. */
function inOneLine({ id, name, appName, summary }) {
  const rows = rowsOf(summary);
  if (rows.length) {
    const [first] = rows;
    // The badge counts everything; the rows can end with "3 more".
    const count = Number(summary.badge) || rows.length;
    if (count > 1) return { label: first.label, detail: `and ${count - 1} more` };
    // A lone row with nothing beside it is the app saying there is nothing.
    return first.detail || summary.badge
      ? { label: first.label, detail: first.detail || '' }
      : null;
  }
  if (!summary.value) return null;
  return {
    // "Habits today" says what the figure is. "Today", on a card about today,
    // does not.
    label: name.toLowerCase() === id ? appName : name,
    detail: [summary.value, summary.unit].filter(Boolean).join(' '),
  };
}

/**
 * What the apps say about today, for the Today card: `[{ key, appId, label,
 * detail }]`.
 *
 * Two widget names carry it. An `agenda` is a list of what is coming up, so
 * each of its rows is a line. A `today` is one app's own day, so it is one line
 * however long it is. An app with a card of its own on the desk is not said
 * twice: `shown` holds the widget types that have one.
 */
export function dayLines(widgets, { shown = new Set(), now = Date.now() } = {}) {
  const day = (widgets || []).filter(
    (entry) => entry?.summary && !shown.has(`${entry.appId}:${entry.id}`),
  );
  const lines = [];
  const nothing = [];
  for (const entry of day.filter(({ id }) => id === 'agenda')) {
    const { appId, appName } = entry;
    const line = (index, label, detail = '') => ({
      key: `${appId}:agenda:${index}`,
      appId,
      label,
      detail,
    });
    if (isStale(entry, now)) {
      // "Today, 3:00 PM" from yesterday would be a lie. The app writes a new
      // list as soon as it is opened.
      nothing.push(line(0, `Open ${appName} to see today`));
      continue;
    }
    const rows = rowsOf(entry.summary);
    if (rows.length === 1 && !rows[0].detail) nothing.push(line(0, rows[0].label));
    else rows.forEach((row, index) => lines.push(line(index, row.label, row.detail)));
  }
  for (const entry of day.filter(({ id }) => id === 'today')) {
    const said = isStale(entry, now) ? null : inOneLine(entry);
    if (said) lines.push({ key: `${entry.appId}:today`, appId: entry.appId, ...said });
  }
  return lines.length ? lines : nothing;
}

/**
 * How far along an app is, to go with a list of the same app's: its `progress`
 * widget, when it has one that is current. `{ percent, said }` or null.
 */
export function progressBeside(widgets, { appId, id }, now = Date.now()) {
  const entry = (widgets || []).find(
    (other) => other?.appId === appId && other.id !== id && other.layout === 'progress',
  );
  const summary = entry?.summary;
  if (!summary || !Number.isFinite(summary.progress) || isStale(entry, now)) return null;
  const said = [summary.value, summary.unit || summary.caption].filter(Boolean).join(' ');
  return { percent: summary.progress, said };
}
