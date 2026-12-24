import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { desktopsApi } from '../../src/desktops/desktopsApi.js';
import SurfaceWindow from '../../src/desktops/SurfaceWindow.jsx';
import '../../src/styles/main.scss';

// Keep the real window and renderer. Only the hub and tab visibility are simulated.
const root = createRoot(document.getElementById('root'));
let view = { id: 'one', title: 'Surface', available: true };
const fixture = (window.fixture = {
  probes: 0,
  reads: 0,
  frames: 0,
  visible: true,
  render(patch) {
    view = { ...view, ...patch };
    flushSync(() => root.render(<SurfaceWindow view={view} desktopId="desk" />));
  },
});
Object.defineProperty(document, 'visibilityState', {
  get: () => (fixture.visible ? 'visible' : 'hidden'),
});

function read() {
  if (fixture.status) throw Object.assign(new Error('Unavailable'), { status: fixture.status });
  return fixture.response;
}

desktopsApi.surfaceCapabilities = async () => {
  fixture.probes++;
  return { screenshot: Boolean(fixture.screen) };
};
desktopsApi.surface = async () => {
  fixture.reads++;
  return read();
};
desktopsApi.surfaceFrame = async () => {
  fixture.frames++;
  return read();
};
desktopsApi.updateView = async (_desk, _id, patch) => fixture.render(patch);
