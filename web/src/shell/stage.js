// Whether something has taken over the whole stage, bar included.
//
// The stage is the rounded area the rail and the top bar frame. A maximized
// window, or an app's own page, has a bar of its own, and two bars one above
// the other say nothing the second one does not. So while one of them is up
// the stage grows over the top bar, the app's bar stands where it was, and
// what the top bar still has to offer (search, notifications, the time) is
// drawn on it.
//
// The window that fills the stage knows it does; the shell around it draws the
// difference. They meet here because one is inside the other's workspace and
// neither can reach the other. It is a stack of claims for the same reason the
// wallpaper is: two owners can overlap for a moment while one replaces the
// other, and the second must not be undone by the first one's goodbye.
import { useEffect, useRef, useSyncExternalStore } from 'react';

const owners = new Map();
const listeners = new Set();

const filled = () => owners.size > 0;

function changed() {
  if (typeof document !== 'undefined') {
    // The stylesheet reads it too: the frame's edges go away with the bar, and
    // what fills the stage says how many controls that bar has at its end.
    const by = [...owners.values()].pop();
    if (by) document.body.dataset.stage = by;
    else delete document.body.dataset.stage;
  }
  for (const listener of listeners) listener();
}

/** Say that `owner` fills the stage as a `window` or a `page`, or null: it does not. */
export function claimStage(owner, by) {
  if ((owners.get(owner) || null) === (by || null)) return;
  owners.delete(owner);
  if (by) owners.set(owner, by);
  changed();
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Is something filling the stage right now? */
export function useStageFilled() {
  return useSyncExternalStore(subscribe, filled, () => false);
}

/** Fill the stage as `by` for as long as this is mounted; null while it does not. */
export function useFillStage(by) {
  const owner = useRef(null);
  if (!owner.current) owner.current = {};
  useEffect(() => {
    const self = owner.current;
    claimStage(self, by);
    return () => claimStage(self, null);
  }, [by]);
}
