// What the rail lists, and in what order.
//
// One list: the apps and tools somebody pinned, in the order they put them, and
// after those whatever else is open on this desktop. A pinned app that is open
// is one entry, not two. Its icon says that it is open and pressing it goes to
// its window, which is what an icon in a dock or a taskbar has always meant.
//
// An app that is running with nothing on screen is not in the list. That is
// something the server is doing rather than something in front of you, and All
// apps already says it.
//
// No React and no DOM, so the rules can be checked without a browser.

/** Is this the window a pin stands for? */
function standsFor(pin, view) {
  return pin.kind === 'app'
    ? view.kind === 'app' && view.appId === pin.id
    : view.kind === 'host' && view.surface === pin.id;
}

const isSettings = (view) => view.kind === 'host' && view.surface === 'settings';

/**
 * `pins` is `[{ kind: 'app' | 'core', id }]` in saved order. `views` are the
 * windows on this desktop. `pageAppId` is the app whose own page is on the
 * stage, which has no window to be listed by.
 *
 * Returns `{ pinned, open, page, settings }`:
 * - `pinned`: `[{ pin, view }]`, where `view` is the pin's window or null;
 * - `open`: the windows no pin stands for, in the order they were opened. A
 *   shortcut that moved every time a window came forward would be one nobody
 *   could reach for without looking;
 * - `page`: `pageAppId` when nothing else in the list names that app;
 * - `settings`: the Settings window, when no pin stands for it. Its button at
 *   the foot of the rail does.
 */
export function railItems({ pins = [], views = [], selectedView = null, pageAppId = null } = {}) {
  const open = views.slice().sort((a, b) => a.position - b.position);
  const taken = new Set();
  const pinned = pins.map((pin) => {
    const own = open.filter((view) => !taken.has(view.id) && standsFor(pin, view));
    const view = own.find((entry) => entry.id === selectedView) || own[0] || null;
    if (view) taken.add(view.id);
    return { pin, view };
  });
  const settings = open.find((view) => !taken.has(view.id) && isSettings(view)) || null;
  if (settings) taken.add(settings.id);
  const rest = open.filter((view) => !taken.has(view.id));
  const named =
    pins.some((pin) => pin.kind === 'app' && pin.id === pageAppId) ||
    rest.some((view) => view.kind === 'app' && view.appId === pageAppId);
  return { pinned, open: rest, page: pageAppId && !named ? pageAppId : null, settings };
}

/**
 * Where a window is, for the mark beside its icon: `front`, `open` or
 * `minimized`, and null when there is no window. Nothing is in front while
 * another page is on the stage, whichever window was last selected.
 */
export function windowPlace(view, layout, onDesk = true) {
  if (!view) return null;
  if (view.window?.minimized) return 'minimized';
  return onDesk && layout?.selectedView === view.id ? 'front' : 'open';
}

/** What a window is doing, in a few words, for its tooltip. */
export function windowState(view, layout) {
  if (!view.available) return 'Needs reopening';
  if (view.window?.minimized) return 'Minimized';
  if (layout?.arrangement === 'maximized' && layout.maximizedView === view.id) return 'Maximized';
  if (layout?.arrangement === 'split') {
    if (layout.primaryView === view.id) return 'Left half';
    if (layout.secondaryView === view.id) return 'Right half';
  }
  return layout?.selectedView === view.id ? 'In front' : 'Open';
}

/**
 * Where a drop at `at` lands among the pins, as an index into the list.
 *
 * Before an item's middle is before it, past it is after it, so the line drawn
 * for the drop is always between two items and never on one. The rail runs down
 * the side of a wide screen and along the bottom of a narrow one, so `axis`
 * says which way "before" is.
 */
export function pinDropIndex(at, boxes, axis = 'y') {
  const [start, size] = axis === 'x' ? ['left', 'width'] : ['top', 'height'];
  for (let index = 0; index < boxes.length; index += 1) {
    if (at < boxes[index][start] + boxes[index][size] / 2) return index;
  }
  return boxes.length;
}
