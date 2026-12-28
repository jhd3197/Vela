// What a window is drawn as: the tile in its bar, on the rail and in the window
// switcher, and the colour its frame takes from it.
import { Robot } from '@phosphor-icons/react';
import { tileColor } from '../appTint.js';
import { coreById } from '../navigation.js';

/**
 * The app `AppIcon` draws for this window: the one running in it, the one a
 * surface belongs to, or the Vela tool it is. The agent's window is Vela's own
 * and takes the colour of Ask, which is the other place you ask for something.
 * Null for a kind of window that has no mark of its own.
 */
export function viewTile(view, apps, name) {
  if (view.kind === 'app' || view.kind === 'surface') {
    return apps?.find((app) => app.id === view.appId) || { id: view.appId, name };
  }
  if (view.kind === 'agent') {
    return { id: 'agent', name, glyph: Robot, color: coreById('ask')?.color };
  }
  const core = view.kind === 'host' ? coreById(view.surface) : null;
  return core && { id: core.id, name: core.label, glyph: core.icon, color: core.color };
}

/** The colour this window is framed in. */
export function viewColor(view, apps) {
  return tileColor(viewTile(view, apps) || { id: view.id });
}
