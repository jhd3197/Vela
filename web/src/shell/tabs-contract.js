// What an app may put in the bar of its own window, and what it may not.
//
// An app with several views used to draw a row of tabs under Vela's title bar,
// two bars where one would do. It can hand that row over instead: it sends the
// names, the host draws them in the window's bar and tells the app which one
// was chosen. The rules are the ones status items follow (`topbar-contract.js`):
// data, never markup; capped counts and capped strings; an icon named from a
// set the host ships, never an image the app controls.
//
// The bar belongs to the window the app is already in, so there is nothing to
// grant, and nothing here is stored or outlives that window.
//
// No React and no DOM here: `tests/bridge.test.mjs` runs it directly.

/** At most this many. The apps Vela ships have four or fewer. */
export const MAX_TABS = 8;

/** One word or two. The bar cuts a longer one short on a small window. */
export const MAX_TAB_LABEL = 32;

/** The line beside them: "Updated 3:01 PM", "Not saved". */
export const MAX_TAB_STATUS = 40;

/** The whole message, encoded. */
export const MAX_TABS_BYTES = 2048;

/** The app's own handle for a tab, sent back when somebody chooses it. */
export const TAB_ID = /^[a-z][a-z0-9-]{0,31}$/;

function refuse(message, status = 422) {
  return Object.assign(new Error(message), { status });
}

function text(value, what, cap) {
  if (typeof value !== 'string') throw refuse(`${what} is text`);
  if (value.length > cap) throw refuse(`${what} is at most ${cap} characters`);
  return value;
}

/** One tab, or the one action beside them. */
function entry(value, what, extra = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw refuse(`${what} is an object`);
  }
  const unknown = Object.keys(value).filter(
    (key) => !['id', 'label', 'icon', ...extra].includes(key),
  );
  if (unknown.length) throw refuse(`Unknown fields: ${unknown.sort().join(', ')}`);
  if (typeof value.id !== 'string' || !TAB_ID.test(value.id)) {
    throw refuse(`${what} id matches [a-z][a-z0-9-]{0,31}`);
  }
  const out = { id: value.id, label: text(value.label, `${what} label`, MAX_TAB_LABEL).trim() };
  if (!out.label) throw refuse(`${what} needs a label`);
  if (value.icon !== undefined) {
    // Checked for its form only. An app and the dashboard are updated apart, so
    // a mark this one does not have is left out rather than refused: the label
    // says what the tab is.
    if (typeof value.icon !== 'string' || !TAB_ID.test(value.icon)) {
      throw refuse(`${what} icon is the name of an icon`);
    }
    out.icon = value.icon;
  }
  return out;
}

/**
 * Check what an app published and return the shape the bar draws:
 * `{ tabs, active, status, action }`. Throws on anything unexpected, so an app
 * is told rather than left believing the bar shows something it does not.
 */
export function validateTabs(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw refuse('Tabs are sent as an object');
  }
  const unknown = Object.keys(value).filter(
    (key) => !['tabs', 'active', 'status', 'action'].includes(key),
  );
  if (unknown.length) throw refuse(`Unknown fields: ${unknown.sort().join(', ')}`);
  let encoded;
  try {
    encoded = JSON.stringify(value);
  } catch {
    throw refuse('Tabs must be plain JSON');
  }
  if (new TextEncoder().encode(encoded).length > MAX_TABS_BYTES) {
    throw refuse(`Tabs are at most ${MAX_TABS_BYTES} bytes`, 413);
  }
  if (!Array.isArray(value.tabs)) throw refuse('Tabs are a list');
  if (value.tabs.length > MAX_TABS) throw refuse(`At most ${MAX_TABS} tabs`);

  const tabs = value.tabs.map((tab) => entry(tab, 'A tab'));
  const ids = new Set(tabs.map((tab) => tab.id));
  if (ids.size !== tabs.length) throw refuse('Each tab has an id of its own');

  const active = value.active ?? null;
  if (active !== null && !ids.has(active)) throw refuse('The active tab is one of the tabs');

  let action = null;
  if (value.action !== undefined && value.action !== null) {
    action = entry(value.action, 'The action', ['disabled']);
    if (value.action.disabled !== undefined && typeof value.action.disabled !== 'boolean') {
      throw refuse('Whether the action is disabled is true or false');
    }
    action.disabled = value.action.disabled === true;
  }
  return {
    tabs,
    active,
    status: value.status == null ? '' : text(value.status, 'The status', MAX_TAB_STATUS).trim(),
    action,
  };
}
