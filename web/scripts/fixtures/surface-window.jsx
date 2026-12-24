import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { desktopsApi } from '../../src/desktops/desktopsApi.js';
import SurfaceWindow from '../../src/desktops/SurfaceWindow.jsx';
import WindowFrame from '../../src/desktops/WindowFrame.jsx';
import useDesktopViews from '../../src/desktops/useDesktopViews.js';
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
    const hidden = Boolean(view.window?.minimized);
    const bounds = hidden ? null : { x: 10, y: 10, width: 980, height: 640 };
    flushSync(() =>
      root.render(
        <WindowFrame viewId={view.id} title={view.title} bounds={bounds}>
          <SurfaceWindow view={view} desktopId="desk" hidden={hidden} />
        </WindowFrame>,
      ),
    );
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
desktopsApi.updateView = async (_desk, id, patch) => {
  if (id === 'opener') fixture.events.push(['patch', patch]);
  else fixture.render(patch);
};

// Opening from a click inside the app must finish its pending focus change
// before the server places the surface on top.
function Opener() {
  const views = useDesktopViews('desk');
  useEffect(() => {
    fixture.views = views;
  }, [views]);
  return null;
}
fixture.events = [];
desktopsApi.views = async () => ({ views: [] });
desktopsApi.openView = async (_desk, request) => fixture.events.push(['open', request.kind]);
fixture.openFromApp = async () => {
  flushSync(() => root.render(<Opener />));
  fixture.views.patchView('opener', { bounds: { x: 10, y: 20, width: 900, height: 600 } });
  fixture.views.patchView('opener', { raise: true });
  await fixture.views.open({ kind: 'surface' });
};
