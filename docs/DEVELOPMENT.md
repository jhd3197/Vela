# Develop Vela

This setup is for changing Vela's source. Normal users run the packaged server.

The separate [Windows portable preview](PORTABLE.md) starts one server per
device. The launcher sets `VELA_DATA_DIR` before importing Vela and binds
a loopback listener. The default app sources and Downloads folder follow
the data directory. Explicit host paths, including additional file shares,
can still point outside it. Test relocation with
`python scripts/run-python-tests.py test_portable_workspace.py`.

Requires Python 3.10+ and Node.js 22.13 or later in the 22.x line (or Node.js 24+).
Clone the hub and prepare a Python virtual
environment using your platform's activation command:

```bash
git clone https://github.com/jhd3197/vela.git
cd vela
git switch dev
python -m venv .venv
```

On Windows PowerShell, activate with `.venv\Scripts\Activate.ps1`. On macOS/Linux,
use `source .venv/bin/activate`. Then:

```bash
pip install -r requirements.txt
npm --prefix web ci
npm --prefix web run build
python scripts/setup-automation-worker.py
python -m vela --open-browser
```

The automation step installs the workflow engine the automations feature runs in.
Skipping it leaves the rest of Vela working; the automations page then explains
that the runtime is missing. See [Automations](#automations).

## The dev launcher

Once the setup above has run once, `./dev.sh` (Linux/macOS/WSL/Git Bash) and
`.\dev.ps1` (native Windows, no WSL) start the backend and the Vite dashboard
together against a disposable `.local/dev-data` directory, so a dev server
never touches an installed Vela's data. Both create the virtualenv and install
missing dependencies themselves, stop whatever is already on the dev ports, and
move to a nearby port when one cannot be freed.

```bash
./dev.sh              # backend on 7700 + Vite on 5173 (hot reload)
./dev.sh frontend     # Vite only — the quick path for CSS/UI-only work
./dev.sh backend      # server only, serving the built dashboard
./dev.sh build        # refresh web/dist without starting anything
./dev.sh check        # the hub checks (npm --prefix web run check)
./dev.sh setup        # first-run setup, end to end
```

`--backend-port`/`--frontend-port` (`-BackendPort`/`-FrontendPort` on Windows)
pin ports; `--no-auto-port` fails instead of moving. `VELA_DATA_DIR` points the
server at a different data directory. `frontend` mode and the Vite proxy follow
`VELA_BACKEND_URL` when the backend is not on 7700.

For live frontend development, leave the server running and run
`npm --prefix web run dev` in another terminal. Open http://localhost:5173.

Run the hub checks:

```bash
npm --prefix web run check
```

This runs ESLint, Prettier's formatting check, Node regression tests, the Python
suite, and the dashboard build, stopping at the first failure. CI uses the same
command. Python is selected from `VELA_TEST_PYTHON`, the repository `.venv`, or
`python` on PATH, in that order. Run `npm --prefix web run format` to apply the
formatting conventions and `npm --prefix web run lint` for a quick code check.
Formatting covers the dashboard source, SCSS, browser scripts and configuration;
generated output, dependency trees and the lockfile are excluded.

See [the repository guide](REPOSITORIES.md) for sibling app development.

## Backend layout

The engine lives in `vela/`. Reuse these foundations when adding a route, a
refusal or a loop.

| Location | Responsibility |
| --- | --- |
| `api.py` | The app factory. Builds the services, mounts the routers, registers the exception handlers and drives startup and shutdown. It defines no route. |
| `router_registry.py` | The ordered mount table, as data: one `RouterSpec` per router, with the prefix, the tags and the services that router's factory takes. |
| `routers/` | One module per group of routes. Each exposes `router(...) -> APIRouter`. |
| `automations/api.py`, `desktops/api.py` | The two routers that predate `routers/`. Same factory shape, listed in the same registry. |
| `webapps.py` | The router that serves installed apps under `/apps/{id}/...`. |
| `managed/` | Managed web apps: the v3 contract, package staging and extraction, the persistent record, the process supervisor, the app-hostname gateway and the operations a person performs. |
| `errors_http.py` | `VelaError` and its subclasses: the typed refusals a service raises. |
| `loop.py`, `loop_registry.py` | `BackgroundLoop` and `BackgroundThread`, and the register of process-lifetime loops. |

### Adding a route

Put it in the module under `routers/` that owns its path group, or add a module
and a `RouterSpec` for it. A factory takes the services it uses as arguments —
nothing reaches into `app.state` — and the registry names them, so a router that
asks for a service that does not exist fails when the server is built rather
than when the route is first called.

Then regenerate the surface inventory in the same commit:

```powershell
$env:VELA_UPDATE_API_SURFACE=1; python -m unittest tests.test_api_surface
```

`docs/API_SURFACE.md` is the committed list of every `METHOD /path` the engine
serves. Regenerating it is how a deliberate route change becomes a reviewable
diff; a diff you did not intend is a defect in the route, not in the doc.

### Hosting an application Vela did not write

`vela/managed/` is a profile of its own, not an extension of the app lifecycle,
because almost nothing an SDK app has applies: no manifest Vela authored, no
bridge, no app storage, no grants. Each module owns one responsibility:

| Module | Responsibility |
| --- | --- |
| `contract.py` | The v3 manifest, and the rules a JSON Schema cannot express: that an archive is really inside its package, that a data directory cannot climb out, that a placeholder is one this host can fill. |
| `packages.py` | Staging, downloading, verifying and extracting release artifacts, with its own much larger bounds and no trust in any name inside an archive. |
| `store.py` | `managed.sqlite` and the directory layout: identity, intent, releases, snapshots, the exclusive operation and the durable journal. |
| `supervisor.py` | The process: argv without a shell, a filtered environment, the readiness probe, ownership by creation token, stopping the tree, and the restart budget. |
| `gateway.py` | The app's own hostname: ASGI middleware in front of everything, the launch exchange and the proxy. |
| `service.py` | The operations, and the order they happen in. |

Two shapes are worth knowing before changing any of it.

**Code is never swapped in place.** Each reviewed release is extracted once into
`releases/<id>/`, and the installation record names the active one. An update is
an extraction and a database commit; a rollback is a database commit. There is
no half-replaced directory, which is why only a *restore* -- the one operation
that replaces the app's own data -- needs a journal and staged renames.

**Intent and observation are separate, always.** What the user wants is in the
store and nothing that happens to a process changes it. What is true right now
is measured by the supervisor and never inferred from having asked for it. A
change that blurs those two is the change that makes Vela lie about whether an
app is running.

The gateway is one of the few modules allowed to import Starlette, and
`tests/test_api_boundaries.py` names it with the reason. It answers requests
itself, in front of the router tree, which is exactly why an app hostname cannot
reach Vela's API.

### Refusing a request

Raise a `vela/errors_http.py` error. `create_app` renders every one of them
through a single handler, so no module below the HTTP boundary imports FastAPI
to say no:

```python
from .errors_http import NotFound

raise NotFound(f"unknown app: {app_id}", code="apps.unknown")
```

The body is `{"detail", "code", "status"}`, plus `"details"` when a raise site
has structured context to add. `detail` is the sentence a person reads and is
the field callers have always used; `code` is `group.reason` and belongs to the
raise site, chosen from what the code does rather than from the message. A
service that already has its own error class — `FileError`, `DesktopError`,
`LifecycleError` — subclasses the base and keeps its own constructor.

### Loops that run for as long as the server does

Build a `BackgroundLoop` (asyncio) or a `BackgroundThread` (blocking work).
Both take a name, an interval, a tick and an optional `first_delay_s` and
`run_while`; `start()` is idempotent, `stop()` interrupts the wait rather than
finishing it, and a tick that raises is logged with the loop's name and the loop
carries on. Every instance registers itself, `create_app` stops what it built,
and the name goes in `EXPECTED_LOOPS` in `vela/loop_registry.py` — which is what
makes a new loop a reviewed addition.

A queue consumer, a per-subprocess reader or a task that runs once per agent run
is not a process-lifetime loop and does not belong here.

### The structural tests

Three tests keep the layout honest, and each one fails on a tree where the rule
has slipped:

| Test | What it refuses |
| --- | --- |
| `tests/test_api_surface.py` | A served route that is not in `docs/API_SURFACE.md` |
| `tests/test_router_registry.py` | A router module nothing mounts, a duplicate mount, a prefix that disagrees with the router |
| `tests/test_api_boundaries.py` | FastAPI imported by a service module, an `HTTPException` anywhere in `vela/`, a route defined in `api.py`, a typed error raised without a code |

## Dashboard structure

The dashboard lives in `web/src/`. Reuse these foundations when adding a feature.
How it is coloured, spaced and drawn — the tokens, the primitive layer and how a
theme works — is in [the design system guide](DESIGN.md).

The dashboard pins a source snapshot of `@cacao/ui` in `web/vendor/cacao-ui`.
The adapters keep Vela's class names, labels, formatting and icon map.
Cacao provides shared React controls, layout helpers, dialog behavior and
notification timers. Vela supplies React and the product styles. A normal
`npm ci` needs no Cacao checkout, Python UI server or registry publication.

To review an update, run `npm ci`, `npm test`, then
`node snapshot.mjs ../candidate` in the Cacao repository's `ui` directory.
Compare that new directory with the pinned files, including the peer range
and package exports. Adopt the complete snapshot together, update the web
lockfile and verify a clean install. Compare both bases with the previous
dashboard and run `node web/scripts/test-shared-ui.mjs` before merging.

From the reviewed Cacao revision, run
`node snapshot.mjs --check ../../vela/web/vendor/cacao-ui` in `Cacao/ui`
when the repositories are siblings. This compares the complete runtime
snapshot without editing it. It allows CRLF and LF line endings and reports
unexpected files, including copied development tools. Other applications
can stay on their own tested snapshots. To roll back a control family,
restore the previous snapshot, lockfile and affected Vela adapters together,
then repeat the clean install, build and browser checks.

| Location | Responsibility |
| --- | --- |
| `styles/main.scss` | Stylesheet entry point; ordered Sass `@use` modules |
| `styles/_tokens.scss` | **Generated** from `design/theme.vela.json`; do not edit by hand |
| `design/` | The stock theme, the OKLCH maths, the token tables and the runtime applier |
| `styles/primitives/`, `components/ds/` | The pieces every widget and card is drawn with |
| `styles/layout/`, `styles/components/`, `styles/pages/` | Shell styles, reusable UI styles, and feature-specific styles |
| `components/ui/` | Shared controls, page states, `Dialog` and `Drawer` |
| `components/` | Vela-specific pieces such as app rows, the shell, and release reviews |
| `hooks/` | Shared resource loading, polling, form state, confirmation and user-triggered action state |
| `operations/` | One shape, one status vocabulary and one reader for every kind of background work |
| `storage.js`, `clipboard.js` | The only places that touch browser storage, the clipboard or `window.open` |
| `navigation.js` | Dashboard routes, page components, labels, icons and mobile visibility |
| `engine.jsx` | One engine status provider shared by the shell and dashboard pages |
| `pages/` | Page composition and feature-specific behavior |
| `api.js`, `store.jsx`, `bridge/` | Authenticated host requests, shared app state, and the host/app boundary |
| `automationsApi.js`, `components/automations/` | Automation requests and the embedded workflow editor |
| `desk/` | The home board: grid geometry, the widget registry and types, the widget renderers, one data provider and the boards client |

Run `npm --prefix web ci` after pulling dependency changes. Vite compiles SCSS
during development and builds; server users need no Sass installation.

Keep theme values as CSS custom properties (`var(--text)`, `var(--bg-card)`,
etc.) so light/dark switching works at runtime. Put new styles in their owning
module and load new modules from `styles/main.scss`. Its current order preserves
the existing cascade, including responsive overrides; do not alphabetize it.
Prefer existing classes and tokens. Add Sass mixins when a repeated styling
pattern needs one, and keep selector nesting shallow.

### Add a desk widget

Widget types live in `web/src/desk/types.jsx`, each with an id, a name, a
category, a default size, a minimum size and a `render` component. Ship a type
only once a real source for it exists; `vela/desk.py` keeps `CORE_WIDGET_TYPES`
in step so a saved board can never name a type the server does not know. Widgets
read from `desk/DeskDataProvider.jsx` rather than fetching for themselves, so a
board with four system widgets still makes one request per source, and that
provider pauses while the tab is hidden. Widgets an app provides are not added
here: they arrive from the app's manifest and render through
`desk/widgets/AppWidget.jsx`.

What apps have published is read once for the whole dashboard, by
`desk/AppSummariesProvider.jsx`, because the desk, the rail's dots, the bell and
All apps all need it. How it is read is in `desk/summaries.js`, with no React in
it, and `tests/desk-summaries.test.mjs` checks it. A row of apps or of text draws
only as many lines as fit its card: ask `desk/grid/size.js` for the number.

The desk nobody has arranged is laid out by `default_boards` in `vela/desk.py`,
each time the board is read, from the apps that have published something. Nothing
is stored until somebody saves.

### Add a dashboard page

For example, a read-only system-status page can use the existing engine API:

```jsx
// web/src/pages/SystemStatus.jsx
import { useEngine } from '../engine.jsx';
import Button from '../components/ui/Button.jsx';
import PageHeader from '../components/ui/PageHeader.jsx';
import LoadingState from '../components/ui/LoadingState.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';

export default function SystemStatus() {
  const {
    engine: data, engineError: error, engineLoading: loading,
    engineRefreshing: refreshing, refreshEngine: refresh,
  } = useEngine();
  return <div className="page-inner">
    <PageHeader title="System status" description="Current engine activity."
      actions={<Button pending={refreshing} onClick={() => refresh()}>Refresh</Button>} />
    {error && <p role="alert">{error.message}</p>}
    {loading ? <LoadingState>Loading engine status…</LoadingState> : data ? (
      <section className="panel">
        <h2>Local engine</h2>
        <p>{data.apps_running ?? 0} apps running.</p>
      </section>
    ) : <EmptyState title="Status unavailable" description="Try refreshing when the engine is reachable." />}
  </div>;
}
```

Import the page in `navigation.js` and add an entry to `dashboardPages`, for
example `{ to: '/system-status', label: 'Status', icon: HardDrives, core: true,
id: 'status', color: '#21a377', component: SystemStatus }`.
`HardDrives` is already imported there. The shell and router both use this
definition. `core: true` makes it one of Vela's own tools: it is listed in All
apps, found by search and can be pinned to the rail like any app, by its `id` and
with a tile in its `color`. `rail: 'foot'` puts it at the bottom of the rail for
everybody, as Settings is. The rail stays on screen at every width,
phones included; a page that needs a panel of its own on a phone renders
`NavDrawer` with a `panel` and a `label`, as Ask does with its conversations.
`childPaths` adds extra routes that render the same page, as
`/ask/:conversationId` does. Embedded `/app/:id` routes remain outside this
list.

Wrap the page body in `WorkspacePage` so it gets the contextual header and the
content surface:

```jsx
<WorkspacePage actions={<Button onClick={refresh}>Refresh</Button>}>
  <div className="page-inner">…</div>
</WorkspacePage>
```

Pass `panel` for a route that needs a context column beside its content (Ask
does) and `scroll={false}` when the page owns its own scrolling regions. Host
pages keep their own `<h1>` in the content; the header carries a `title` only
where the content does not, as in Ask, and is not drawn with nothing in it.

`Button` defaults to `type="button"`; form submissions explicitly use
`type="submit"`. Use `variant="primary"`, `variant="danger"`, or
`variant="ghost"`, `size="small"`, and `pending` as needed. Navigation uses
React Router's `Link` with existing button classes. `PageHeader.actions` accepts
buttons, filters, or other page controls.

Wrap one input, select, or textarea in `FormField` to connect its label and
optional help/error text. Keep its existing layout wrapper and own its value:

```jsx
<div className="field">
  <FormField label="Server" hint="Address reachable from this engine." error={error}>
    <input value={endpoint} onChange={event => setEndpoint(event.target.value)} />
  </FormField>
</div>
```

Import `FormField` from `../components/ui/FormField.jsx`. It preserves an
explicit input ID, generates one otherwise, and connects help/errors through
`aria-describedby`. It does not perform validation or save the field.

### Make an app look like part of the server

An app owns everything inside its frame. To have the server draw the rail, the
app's name and its state around that frame instead of the app carrying its own
bar, declare `"view": {"surface": "embedded", "chrome": "hub"}` in `app.json`.
`compact` (the default) and `seamless` keep their existing standalone chrome, so
this is an explicit, per-app choice and nothing changes until a manifest opts in.

An app with a row of tabs can hand it to the bar of its window with
`Vela.tabs.publish`, which leaves one bar there instead of two. See
[App tabs in the window bar](CONTRACT.md#app-tabs-in-the-window-bar). The host's
side is `web/src/shell/tabs-contract.js` (what may be sent),
`web/src/shell/AppTabs.jsx` (how it is drawn) and `web/src/shell/tab-icons.js`.
The icons are generated: to offer another, add its name to
`web/scripts/build-tab-icons.mjs`, run it, and list the name in the contract.

[The design system guide](DESIGN.md) describes the tokens the server draws
itself with, and what a theme may change. An app does not receive them: it is
told `light` or `dark` and nothing more.

For the appearance itself, copy `vela-app.css`, `vela-theme.js` and
`vela-viewport.js` from a generated app (`create-vela-app`) or from
[vela-templates](https://github.com/jhd3197/vela-templates). They provide the
server's surfaces, spacing and controls, mirror the server's light/dark
preference from the bridge context onto `data-vela-theme`, and mirror the
reported viewport insets onto `--vela-inset-*`. Override `--vela-accent` to keep
the app's own identity.

Size the app to the frame it was given: `vela-app.css` uses `height: 100%` and
shrinkable regions, not a viewport unit. Inside a frame `100dvh` is the frame's
height, `env(safe-area-inset-*)` is zero, and the frame's own visual viewport
describes the frame rather than the phone. The host sizes the frame to the
workspace it can actually show and reports what it could not show; `.vela-layout`
subtracts that once. Do not subtract it again lower down, and do not add a
second estimate of the keyboard.
[vela-notes](https://github.com/jhd3197/vela-notes) is the worked example of a
list-plus-editor app using this layout. No host code, DOM or credentials are
shared: the bridge already sends the theme, and the stylesheet is the app's own.

### Share behavior where the semantics match

`EngineProvider` is mounted once above the dashboard routes in `main.jsx`.
Use `useEngine()` for engine status instead of creating a separate resource in
each page. The shell and pages share the same data, error and refreshing state;
navigation retains that state. Automatic polling waits ten seconds after each
completed request. `refreshEngine()` shares a pending request rather than
duplicating it. Failed refreshes retain the last successful data, and unmounting
the provider aborts its request and stops polling. Existing imports from
`store.jsx` remain supported through its re-export.

`useResource(loader, { enabled, intervalMs })` fetches on mount and returns
`data`, `error`, `loading`, `refreshing`, and `refresh`. Polling is optional and
waits for the previous request to finish. Concurrent refreshes share the same
request. Errors retain the last successful data; the caller chooses how to
display that state. Cleanup aborts the request and ignores late responses.
It does not cache across components.

Use a stable API method as the loader, or `useCallback` for an ID-specific
loader such as `options => api.getStatus(id, options)`, with `[id]` as its
dependencies. Pass the supplied options through to support abort signals.
Changing the loader clears the old resource; `enabled: false` stops it and
clears the displayed result. Do not pass an inline loader that changes on
every render. See `useAppStatus` in `store.jsx` for a working example.

`useAsyncAction()` returns `run`, `pending`, and `error` for user-triggered
work. `await run(() => api.someAction())` returns `{ value }` on success or
`undefined` on failure, a duplicate submission, or unmount. Check that result
before updating local state. It handles errors and prevents duplicate pending
submissions; it never retries an action automatically. See `AppConnection.jsx`
and `ReleaseImport.jsx` for real consumers. Key an app-specific form by app ID
so switching apps also ends its old action scope.

### Forms and confirmations

`useForm({ initialValues, validate, onSubmit })` owns a form's values, which
fields have been touched, which have changed, whether a submit is in flight and
where a server's complaint belongs. It renders nothing: `ui/FormField` is still
the field and `ui/Button` still carries `pending`, which this sets.

```jsx
const form = useForm({
  initialValues: { topic: '' },
  validate: (values) => (values.topic.trim() ? {} : { topic: 'Pick a topic.' }),
  onSubmit: async (values) => api.updateSettings({ ntfy_config: values }),
});

<form onSubmit={form.handleSubmit}>
  <FormField label="Topic" error={form.fieldError('topic')}>
    <input {...form.fieldProps('topic')} />
  </FormField>
  {form.formError && <p role="alert">{form.formError}</p>}
  <Button type="submit" pending={form.submitting} disabled={!form.dirty}>Save</Button>
</form>
```

A second submit arriving in the same tick — a double-clicked Save, before React
has committed the disabled button — is ignored. `validate` returns a
`{ field: message }` map and reveals every field when it fails; `onSubmit` that
throws puts the message under the named field, or under the form when it names
none. `reset(nextValues)` makes a record that arrived, or one that has just
been saved, the new baseline. `formState.js` is the reducer behind it, with no
React in it, and `tests/form-state.test.mjs` tests it directly.

`useConfirm()` returns the dashboard's one confirmation dialog:

```jsx
const confirm = useConfirm();
if (!(await confirm({ title: `Delete ${name}?`, message: '…', confirmText: 'Delete' }))) return;
```

`ConfirmProvider` is mounted once in `main.jsx`, outside `AuthGate`, because
signing out asks too. Pass `onConfirm` when the work should happen inside the
dialog — it then shows its pending state, stays open if the work fails and says
why, which is what a delete that can lose a race needs. Outside a provider the
hook warns and resolves `true`, so a fixture that mounts part of the tree still
works. Do not use `window.confirm`; the browser-boundary ratchet fails on it.

### Browser storage, the clipboard and a second window

`storage.js` and `clipboard.js` are the only modules allowed to name
`localStorage`, `sessionStorage`, `navigator.clipboard` or `window.open`.
Reading or writing either storage area throws outright in private mode, with
site data blocked and when the quota is full, and `navigator.clipboard` does
not exist at all over plain HTTP — which is exactly how a Vela server on the
home network is reached.

```js
import { readLocal, writeLocal, readJson } from '../storage.js';
import { copyText, openExternal } from '../clipboard.js';

const theme = readLocal('vela-theme', 'light');   // the fallback on any failure
const stored = writeLocal('vela-theme', 'dark');  // false when the browser refused
const board = readJson('vela.board', null);       // null when absent or not JSON
if (await copyText(link)) setNote('Link copied.'); // selection fallback included
openExternal(`/apps/${id}/`);                      // always with noopener
```

`canStore()` says whether this browser will keep anything at all, for the few
places that have to tell the user their choice will not outlive the tab.

### Background work: one shape

Everything the engine does for a user that takes time — an automation run, an
agent desktop's task, an update, a backup, an install, the health sweep — is
presented from one record built in `operations/normalize.js`:

```js
{ key, kind, title, subtitle, status, needsAttention, progress,
  startedAt, updatedAt, href, source }
```

`operations/status.js` is the one status-to-tone-and-label table; a ratchet
fails the check if another file grows one. `OperationsProvider` reads every
source once for the whole dashboard, and `useOperationsContext()` is how the
rail's dot, the notification bell, the desk's Needs you widget and the System
page's Activity section all read the same list.

To add a kind of background work:

1. Write a normalizer in `operations/normalize.js` that returns the shape, or
   `null` when there is nothing to report — an idle thing is not an operation.
   If the source does not have a field, the field is `null`. Do not invent a
   timestamp or a step count; record the gap in the plan's progress file so the
   engine can close it.
2. Add its status spellings to `operations/status.js` if the engine uses words
   the table does not have yet.
3. Load it in `operations/useOperations.js` through a `useResource` loader and
   pass it to `normalizeOperations`. Do not add a polling convention of your own.
4. Capture a real payload with `python scripts/capture-operations-fixtures.py`
   and add a case to `tests/operations.test.mjs`. The fixtures come from a
   disposable engine, never from a hand-written idea of the response.

Every surface then shows it, in the same words, with no further work.

### Ratchet guards

`web/scripts/ratchets/` holds small, dependency-free guards over the source
tree; `npm --prefix web run check` runs them. [TESTING.md](TESTING.md) covers
running and updating them. To add one, write a module whose default export is:

```js
export default {
  id: 'my-guard',
  describe: 'What it looks for.',
  fix: 'What to do instead.',
  scan() {
    return [{ file: 'web/src/thing.js', line: 12, key: 'what was found' }];
  },
};
```

`_lib.mjs` has `sourceFiles`, `readLines` and `matchLines`. Node built-ins
only: a guard must run from a fresh clone before anything is installed. Then
`node web/scripts/ratchet.mjs --update` records today's numbers, and the guard
starts working from that day without blocking the tree it was written for.

### Shared dialogs and drawers

Use `Dialog` or `Drawer` for modal overlays. Both use native modal dialogs for
focus containment and background isolation, restore focus to the opener on
close, and keep page scrolling locked until the last modal closes. Supply an
accessible name using `aria-labelledby` or `aria-label`. Keep `open` controlled
by the caller and pass `onClose` to update it; do not call native `.close()` or
use `form method="dialog"` in consumers.

```jsx
import { useId, useRef } from 'react';
import Dialog from '../components/ui/Dialog.jsx';
import Button from '../components/ui/Button.jsx';

function ConfirmChanges({ open, pending, onClose, onConfirm }) {
  const titleId = useId();
  const cancelButton = useRef(null);
  return <Dialog open={open} onClose={onClose} pending={pending}
    initialFocusRef={cancelButton} aria-labelledby={titleId}>
    <h2 id={titleId}>Apply changes?</h2>
    <p>Review your changes before applying them.</p>
    <Button pending={pending} onClick={onConfirm}>Apply</Button>
    <Button ref={cancelButton} disabled={pending} onClick={onClose}>Cancel</Button>
  </Dialog>;
}
```

`pending` prevents Escape/backdrop dismissal. Disable the consumer's Cancel
and competing action buttons during that work too. `initialFocusRef` selects
a safe starting control, usually Cancel or Close. When the opener may disappear
(for example, a menu item), `returnFocusRef` provides a fallback focus target.
Dialog backdrop dismissal is off by default; opt in with `closeOnBackdrop`.
Drawer enables it by default,
while preserving Vela's existing side-panel layout and full-width phone view.
Use its `drawer-header`, `drawer-body` and `drawer-footer` sections for content.
Keep permission reviews, saving and error messages in the feature itself.
See app details, release review and the unsaved-work prompt for real consumers.

### Layouts, touch and the viewport

One service owns viewport measurement: `src/viewport.js`, started once in
`main.jsx` and read through `hooks/useViewport.js`. It observes the visual
viewport, coalesces events to one measurement per frame, notifies consumers only
when a value they can see has changed, and publishes three custom properties on
the document so most layout needs no React render at all:

| Property | Meaning |
| --- | --- |
| `--vela-visible-height` | The height the browser is actually showing, in CSS pixels |
| `--vela-visible-top` | Where that rectangle starts inside the layout viewport |
| `--vela-keyboard-inset` | The bottom gap attributable to an on-screen keyboard |

Always give these a fallback (`var(--vela-visible-height, 100dvh)`) so a page
loaded before the service starts, or a browser without `VisualViewport`, still
lays out. Do not add a listener of your own; subscribe to the service instead,
so there is one measurement and one policy.

A smaller visible rectangle is not proof of a keyboard. Browser chrome moves by
about a toolbar's height, and pinch zoom can halve the rectangle while occluding
nothing. `--vela-keyboard-inset` is non-zero only when a text entry holds focus,
the page is not zoomed, and the remaining gap is large enough to be a keyboard —
so a browser that already resized the layout is never charged twice. While the
reader is zoomed, `--vela-visible-height` falls back to the layout viewport: a
zoomed page keeps its layout and is panned, not reflowed.

Subtract each inset exactly once, and say where:

- `.shell` keeps the dynamic viewport. Keyboard-sensitive regions inside it, such
  as Ask's workspace, subtract `--vela-keyboard-inset` themselves.
- `.appview`, which renders outside the shell, is sized to the visible rectangle,
  so an app frame inside it has nothing left to subtract.
- Dialogs and drawers are in the top layer, outside ordinary shell layout, so
  they apply the same geometry directly.
- An app frame is told what remains occluded, in the frame's own coordinates, as
  `context.viewport.insets`.

Structural thresholds are named once in `styles/_breakpoints.scss`, with the
reason for each, and mirrored in `src/breakpoints.js` for the few components
that decide what to render rather than how to style it. Ordinary reflow — a grid
that wants more columns, a header row that wraps — belongs to `auto-fit`,
`flex-wrap` or a container query, not to a new threshold. Give an `auto-fit`
track `minmax(min(240px, 100%), 1fr)` so it cannot outgrow a narrow container.

`styles/layout/_mobile.scss` is imported last and owns the shared touch policy:
a 16px floor on field text so iOS does not zoom on focus, `touch-action:
manipulation` on ordinary controls while pinch zoom, panning and selection stay
available, and `overscroll-behavior-y: contain` on each region that scrolls.
Do not suppress selection, context menus or scrolling globally, and keep
`touch-action: none` scoped to a surface that owns a custom gesture — the
workflow canvas does this inside `.tr-canvas-v2`, with visible fit and zoom
controls beside it.

Do not remount an iframe, editor, conversation or canvas because its container
crossed a threshold: keep the same instance, its unsaved text, its selection and
its scroll position across the change.

Keep app lifecycle operations in the existing app provider. Keep permission
reviews, grants and migration decisions explicit in their feature components.
New HTTP endpoints should call Vela's existing Python domain services; add
domain routers when route growth warrants them. Independent apps and their SDK
remain in sibling repositories, as described in [REPOSITORIES.md](REPOSITORIES.md).

Run the relevant [checks and browser suites](TESTING.md), including both themes
and desktop/phone layouts for shared styles or controls. Add an Unreleased
changelog entry for user behavior or contributor workflow changes.

## Automations

Automations are a Python service in `vela/automations/` plus a private Node worker
in `scripts/automation-worker/`. Vela owns everything durable — saved workflows,
revisions, permissions, schedules, runs and their events, all in
`automations.sqlite` beside the app data. The worker only executes one approved
revision at a time and asks Vela to perform every side effect.

| Location | Responsibility |
| --- | --- |
| `automations/catalog.py` | The one vetted node catalog, shared by the editor, validation and the worker |
| `automations/validate.py` | What may be stored as a draft, and what may be activated or run |
| `automations/store.py` | SQLite: workflows, revisions, runs, events, grants, schedules, webhooks, approvals |
| `automations/effects.py` | Permission checks and the app-action and notification effects |
| `automations/worker.py` | Starting, supervising and stopping the Node worker |
| `automations/service.py` | The run queue, the scheduler and the HTTP-facing behavior |
| `scripts/automation-worker/` | The worker: its stdio protocol and its executor allow-list |

Adding a step means changing three places that must agree: its definition in
`catalog.py`, any extra rules in `validate.py`, and its executor in
`scripts/automation-worker/src/executors.mjs`. A node type with no executor is
refused rather than skipped, on both sides of the boundary.

The dashboard embeds Tramo's own editor (`@tramo/editor`) with a registry built
from the server's catalog, so the step picker can only offer what Vela will also
validate and execute. Tramo's `--tr-*` variables are mapped to Vela's theme
tokens in `styles/components/_automation-canvas.scss`, scoped to the editor.

### Set up and update the runtime

```bash
python scripts/setup-automation-worker.py
```

This installs the pinned `@tramo/runtime` from npm and writes
`scripts/automation-worker/provenance.json` recording where it came from. When
that version is not published yet, pass a local Tramo checkout — a
development-only path that is recorded as such in the provenance file:

```bash
python scripts/setup-automation-worker.py --tramo-source ../tramo
```

Tramo is developed in its own repository; see [REPOSITORIES.md](REPOSITORIES.md).
Fix anything generic there rather than in Vela, and adopt it here by changing the
pinned version.

### What is deliberately excluded

Tramo ships many more node types than Vela registers. The ones that compile
configuration strings with `new Function` — `js-transform`, `if`, `switch`,
`json-parse`, the loop family, the state variables, `call-flow` — and the ones
that reach the network directly — `http-request`, `mcp-tool-call`, the AI nodes —
are left out of the executor registry, not merely out of the picker. A separate
process is isolation for crashes and lifetimes, not a sandbox; leaving an
executor unregistered is what makes its node unreachable.

### Ship the runtime in a download

```bash
python scripts/fetch-node-runtime.py
```

This downloads the pinned Node binary, verifies it against the official digest
committed in that script, and puts it in `.local/node-runtime/`. `build-server.py`
adds it and the worker to the bundle, and says which of the two is missing if a
build would ship without automations. It adds roughly 80 MiB to the installed
size and about 30 MiB to a download.

## Desktops

A desktop is a persistent workspace: a name, an appearance, and the desk's two
responsive boards. `desktop` and `phone` are two layouts of *one* workspace, not
two workspaces — that distinction is why `vela/desktops/` sits above
`vela/desk.py` rather than replacing it. (`vela/desktop.py`, singular, is the
Windows tray and is unrelated.)

| Location | Responsibility |
| --- | --- |
| `desktops/models.py` | What may be stored: ids, names, appearance references, bounds |
| `desktops/store.py` | `desktops.sqlite`: desktops, boards, appearance, wallpaper assets |
| `desktops/migration.py` | Turning the existing `desk.json` into Desktop 1, exactly once |
| `desktops/service.py` | The rules: board validation and repair, asset reference counting, deletion |
| `desktops/api.py` | `/api/desktops`, hub-authenticated like every other `/api` route |

Board geometry is not re-implemented. `vela/desk.py` still decides what a board
may contain: `validate_widgets` on the way in, `repair_widgets` on the way out.

### One desk, two names for it

`/api/desk`, the `desk` appearance keys in `/api/settings`, and `/api/wallpaper`
are the first desktop under their original names. They are aliases, not a second
store: same rows, same revision, same 409 with `X-Vela-Desk-Revision`. Keep it
that way — two writable copies of one board is how an arrangement gets lost.

Revisions are per concern. Renaming a desktop, arranging it and changing its
wallpaper each have their own, so two people doing unrelated things in the same
workspace both succeed.

### Migration

It runs once, on the way up, and is lossless: both boards, every widget id and
position, the chosen wallpaper and the uploaded image. `desk.json` and the old
`wallpaper.*` file are left where they are.

A board with nothing stored is one nobody has arranged, and `boards()` lays it
out when it is read. Every Vela up to 0.3.1 wrote its starting board down on the
first run whether or not anyone touched it, so a stored board that is still
exactly that one counts as never arranged too (`never_arranged` in
`vela/desk.py`). Any other board is left as it is.

A widget whose type no longer exists is *not* dropped during migration —
unknown types are dropped when a board is read, which is where that decision has
always been. The order is deliberate: the image is copied and verified first,
outside any transaction, into a file named after its own SHA-256; then one
transaction writes the desktop, its boards, its appearance and the marker
together. A crash before the commit leaves an orphan file that the next run
either reuses or sweeps. It never leaves two Desktop 1s.

### Wallpaper assets

Uploaded images live in `desktop-assets/<sha256><ext>`. Addressing them by
content is what lets two desktops draw the same photo without two copies, and
stops one of them deleting it from under the other. `cleanup_assets()` removes
files nothing references and rows whose file is gone; it runs at start-up and
after anything that can drop a reference.

`desktops.sqlite` is in `BACKED_UP_FILES` because appearance used to live in
`settings.json` and a restore that stopped bringing the wallpaper back would be
a regression. The image files are not backed up — they never were — so a
restored desktop whose picture is missing falls back to a painted one.

The painted set itself is not in the repo or the installer. Each wallpaper is
published once as a 4x master on the `wallpapers-v1` GitHub release, with its
digest pinned in `vela/assets/wallpapers.json`. The first start downloads the
masters and derives the desk picture (1672x941) and picker thumbnail
(480x270) under `<data_dir>/wallpapers/` — see `vela/bundled_wallpapers.py` —
and `/wallpapers/*` is served from that directory rather than from
`web/dist`. `scripts/build-wallpaper-masters.py` rebuilds the masters and the
manifest when the source art changes; the derived files are regenerable, so
they are never committed or backed up.

### Views and windows

A **view** is what is open on a desktop. It is the identity that survives being
minimized, maximized, moved between panes and restored; the app process it talks
to has its own, shorter, life. Keeping those apart is the point: minimizing a
window must not end a session, and closing one must not stop an app another
desktop is also showing.

| Table | Holds |
| --- | --- |
| `desktop_views` | What is open: kind, app and installation, owner surface or URL, title, who opened it, and the small navigation state it may remember |
| `desktop_view_presentation` | Where the window is: bounds, restore bounds, minimized, stacking |
| `desktop_layout` | One arrangement per desktop: floating, maximized or split, its panes, the divider and the selected view |

Four kinds of view. `app` and `web` are things an agent can be pointed at;
`host` and `agent` are the owner's own controls and are marked
`agentViewable: false` at the service boundary rather than in every caller. A
`host` view names one of a closed list of surfaces — one that could name any
path would be a way to put the owner's dashboard, and its credentials, inside
something that is not the owner's dashboard.

**Installation binding.** An `app` view records the installation identity it
opened against, and `available` is computed by comparing that to the current one
on every read. That is deliberately not a hook at uninstall time: a hook is
something a future code path can forget to call, and a window pointing at a
replaced installation is exactly what must never be treated as still bound.

**Revisions.** Only `PUT /layout` carries one. Opening a window, moving it and
selecting it happen constantly, and charging them against the layout revision
would make every click conflict with a drag somebody else was finishing.

`web/src/desktops/window-state.js` is the geometry, with no React, no DOM and no
fetch in it — because it is the part that has to keep being right after someone
rotates a tablet, zooms to 200% or opens a layout saved on a monitor they no
longer own, and `tests/desktop-window-state.test.mjs` can ask it all of those
questions in milliseconds instead of only in a browser at one size.

`DesktopViewHost` draws the windows over the desk, `WindowFrame` is the chrome
(its colours come from `toneStyle` in `web/src/appTint.js`),
`AppWindow` is what goes inside an app window, and `useDesktopViews` keeps a
fast local copy of the server's records: a window follows the pointer at the
refresh rate and the write happens once, on a trailing edge, because a gesture
that emitted a request per frame would be a request storm. `window-writes.js`
is that copy's way to the server. The writes of all the windows go out one after
another, because the last one to come forward has to be the last one written, and
an answer is used only while nothing newer was done: an old answer taken at its
word hid a window again right after somebody brought it back. Closing a window
waits for nothing and a drag is written as it ends, so a page reloaded straight
after loses neither.

`web/src/desktops/view-lifecycle.js` owns one app view's session and bridge and
the end of both. The full-screen app page and the desktop's windows share it;
two copies of "open a session, attach a bridge, revoke on the way out" would be
two places for the revoke to be forgotten.

A window that is put away or covered stays mounted, at its own place and size, and
is only not shown: taking its frame out of the document would restart the app and
lose what was typed. For the same reason a window keeps its element when it comes
forward and carries its place in the stack as a style. `web/src/shell/stage.js`
says when a window or a page fills the stage, which is when the top bar gives its
place to that one's bar.

### What an agent is allowed to change

Vela already had three kinds of caller — the owner at the dashboard, an app in
its iframe, an automation running a reviewed workflow. An agent is a fourth, and
deliberately none of the others. It is not the owner, because owner
authentication is what approves things and an agent approving its own effects
would make approval meaningless. It is not an ordinary app session either: that
one carries everything a manifest declares, for an hour, and an agent gets only
what one run on one desktop needs, for minutes.

| Location | Responsibility |
| --- | --- |
| `desktops/principals.py` | What an agent session is, and how any code holding a session asks whether a person or a run is behind it |
| `desktops/effects.py` | Every `/api/app` operation, classified; and the vocabulary for how an effect ended |
| `desktops/policy.py` | What a desktop allows: apps, sites, approval mode, granted actions, budgets |
| `desktops/grants.py` | What has actually been allowed, stored beside the app data it authorizes changes to |
| `desktops/gateway.py` | The coarse check, run on every app-scoped request before a handler sees it |

**Classification is a list, and the default is no.** `effects.OPERATIONS` maps
each `(method, path)` under `/api/app` to an operation and an effect class. A
route nobody classified has no class, so there is nothing to grant, so the
gateway refuses it. That is the point of the list being a list: a route added
without a thought about agents is refused rather than waved through.

**Grants live in `app-data.sqlite`, not in `desktops.sqlite`.** Not where they
conceptually belong — where they can be checked. A grant is read inside the
transaction that writes the effect it authorizes, so revoking it and committing
the effect contend for one SQLite write lock and one of them wins outright.
Storing them with the desktop would have meant two databases, two transactions
and a window between them, and "we check, then we write" is not a sentence worth
having here. `tests/test_agent_permissions.py` races the two a dozen times and
asserts the invariant: a refusal changed nothing, a success happened.

**Every service that can change something takes a `guard`.** `AppServices`,
`Actions`, `Widgets` and `Connections` are constructed with
`Desktops.effect_guard`. It returns `None` for a person and, for an agent, a
callable that service runs inside its own write transaction. That is why a
clicked Save in an agent's window follows the same rule as a tool call: both are
the same route, the same session and the same check. `AppStorage.write` and
`snapshot` grew an `authorize` hook for this.

The one boundary that cannot work that way is a connection: a request to another
service cannot be rolled back, so the check happens before dispatch and a lost
response stays `unknown` rather than becoming `failed`.

**Changing a policy revokes everything issued under it** — every grant row and
every agent session for that desktop. Narrowing what an agent may do has to take
effect now, not when something is next re-checked, and the only way to mean that
is to remove the authority rather than mark it stale. Deleting a desktop and
stopping a run do the same.

Grants name the installation identity and the manifest fingerprint they were
reviewed against, so updating or reinstalling an app does not hand the new one a
decision somebody made about the old one. A grant carrying a request digest
covers that exact request and nothing else.

### The dashboard side

`web/src/desktops/` owns which workspace the browser is looking at.

| Location | Responsibility |
| --- | --- |
| `desktopsApi.js` | The scoped routes. Every call names a desktop, so a caller cannot forget which one |
| `DesktopsProvider.jsx` | The list, the selection and the appearance, above the routes |
| `DesktopSwitcher.jsx` | The desktop menu in the top bar, plus create/rename/delete |
| `DesktopRoute.jsx` | `/desktops/:id` — selects that desktop and shows the ordinary desk |
| `AppsOverlay.jsx` | All apps, drawn over the current page rather than replacing it |

The selection lives in `localStorage`, not on the server. A phone and a laptop
are two viewers of one server, and one of them choosing Desktop 2 must not move
the other. It is re-resolved against the list on every load, so an id deleted
elsewhere falls back to the first desktop instead of showing an empty board.

The desk waits for its own board before drawing anything, because showing one and
then rearranging it would be wrong on every desk. The board takes one request
longer to arrive than the page does: the page has to know which desktop it is for.

All apps follows `SettingsProvider`: `/apps` still works as a link and a
bookmark, and the rail's button opens the overlay in place. While it is up, the
workspace behind is marked `inert` and `aria-hidden` — its own search field must
not be the second searchbox a screen reader finds — and the rail stays live
because it is how you leave.

## Agent desktop runtime

Agent desktops render their app views in a managed Chromium that Vela starts and
stops, in `scripts/browser-worker/`. The parts that exist today are the ones the
rest of the feature has to be able to rely on: the stdio protocol, the network
boundary and the browser session that applies it.

| Location | Responsibility |
| --- | --- |
| `scripts/browser-worker/src/protocol.mjs` | The versioned stdio envelope and the identities a command must carry |
| `scripts/browser-worker/src/network-policy.mjs` | What a desktop may reach: the Vela gateway and the owner's approved sites, nothing else |
| `scripts/browser-worker/src/session.mjs` | One desktop's browser: its context, its views and the policy applied to every transport |
| `tests/agent-boundary.test.mjs` | The boundary, checked against a real browser rather than a mocked policy |

### The supervised process

`vela/desktops/runtime.py` owns the worker's whole lifetime, following
`vela/automations/worker.py` — two workers that fail the same way are two
workers a maintainer only has to learn once. It starts hidden on Windows,
speaks the frozen NDJSON protocol over its own pipes, receives no Vela
credential and no network address, and is stopped when Vela stops.

Both ends watch. Vela sends a heartbeat; the worker exits on its own if Vela
goes quiet, because a force-killed server cannot send `shutdown` and a browser
running with nobody to stop it is the failure worth preventing. A worker that
dies takes its browsers with it and the desktops it held are gone — a browser
session cannot be recreated, and pretending otherwise would mean an agent
believing it is still looking at a page that is not there.

Images never travel on the control channel. `view.capture` writes a PNG named
after its own digest into a directory Vela passes on the command line and
returns the name; one oversized capture taking the whole protocol down with it
is the thing that avoids.

`GET /api/desktops/runtime` reports whether agent desktops can run here at all,
before any work is accepted, with a reason somebody can act on rather than the
word "unavailable".

### Set up the runtime

```bash
python scripts/setup-browser-worker.py
```

This installs the pinned `playwright-core` and the Chromium build that version
expects, then writes `scripts/browser-worker/provenance.json` recording both.
`--check` reports what is installed without changing anything; `--skip-browser`
installs the package alone and leaves the runtime unavailable. Downloading a
browser is a deliberate setup step, never something a running task does.

Sessions launch the full Chromium (`channel: 'chromium'`), not the headless
shell the runtime would otherwise pick: the agent's screen is the same screen a
human takes over, so it has to render through the same engine. Chromium's own
sandbox stays on — a platform that cannot run it is reported unavailable rather
than launched with the sandbox disabled.

### The page the agent's browser loads

`web/agent-host.html` is a second Vite entry, not the dashboard with pieces
hidden. Hiding is a rendering decision and this has to be a structural one: the
page has no rail, no navigation, no settings, no approval controls and no way to
reach another app. A page saying "Approve" is never what authorizes an effect,
and the surest way to keep that true is for the page an agent looks at not to
have one.

Its session arrives in `window.__velaAgentSession`, put there by the worker with
`addInitScript` before the page is navigated to — not in the URL, because an
address is written down in more places than anybody intends and a bearer token
in one of those is a bearer token in a log. The page reads it once and deletes
it. The app's own iframe is sandboxed and cross-document, so it cannot read the
host page's variables either.

The host page and the dashboard share `useAppFrame`: the session, the bridge and
their teardown are the same code, and the chrome around them is what differs.

### Turning an agent on

`POST /api/desktops/{id}/enable-agent` checks first, starts second, converts
third, and marks the desktop only once all three have happened. A conversion
that reported success with nothing behind it would be worse than one that
refused, because everything after it would be built on the report. A failure
part-way closes the browser it opened rather than leaving a half-converted
desktop.

A window that cannot come along says so in `notes` rather than being dropped:
the person chose to have it open, and "it is not there any more" is not an
acceptable way to find out it could not move.

The gateway policy the worker is handed is *derived* from the owner's policy
rather than stored separately, so there is one answer to "what is allowed" and
the browser's copy cannot drift from the one the effect boundary checks. Its
path prefixes are as narrow as paths allow — the host page, its assets, the
bridge routes, and each allowed app's content by id rather than `/apps/`.

### Where the boundary is enforced

A separate browser context per desktop separates cookies, storage and input. It
is not a sandbox for hostile code, so the network boundary is enforced
separately and in more than one place, because no single hook covers every
transport:

- `context.route` screens documents, subresources, redirects and `fetch`.
- `context.routeWebSocket` screens handshakes, which `route` does not see.
- A `framenavigated` guard catches a navigation that arrived some other way.
- Service workers are blocked, because a worker sits between the page and the
  screened network.
- `response.serverAddr()` is re-checked against the policy, because a URL cannot
  tell you that an approved hostname resolves to a private address.

Loopback is denied except for the one gateway origin, under the path prefixes
Vela publishes for it; the owner API is not one of them. The check understands
the spellings that hide a private address — `2130706433`, `0x7f000001`, `127.1`,
`[::ffff:127.0.0.1]`, `169.254.169.254` — because a denial that only matches
dotted quads is not a denial.

### What a run can perceive and do

`vela/agent_runs/` holds the run's side of an agent desktop: what it may see,
what it may do and the evidence it leaves. It is kept apart from
`vela/desktops/` deliberately — a desktop exists whether or not anything is
running in it.

| Location | Responsibility |
| --- | --- |
| `vela/agent_runs/tools.py` | The declared tool surface, its argument bounds and the one vocabulary refusals are answered in |
| `vela/agent_runs/observations.py` | The no-progress rule and the bounded action record |
| `scripts/browser-worker/src/observe.mjs` | The host-owned collector that reads a page, and the mutation counter installed in every document |
| `scripts/browser-worker/src/targets.mjs` | One observation per view, and re-checking a control before it is touched |
| `scripts/browser-worker/src/input.mjs` | The six ways an agent may touch a view, each one bounded |
| `tests/agent-tools.test.mjs` | Observation and input against a real page, with the refusals as the point |
| `tests/test_agent_tools.py` | The same tools through a listening Vela, a managed browser and the Notes fixture |

**The surface is eleven tools.** `desktop.observe`, `desktop.open_app`,
`desktop.open_site`, `desktop.select_view`, `desktop.click`, `desktop.type`,
`desktop.keypress`, `desktop.scroll`, `desktop.wait`, `app.invoke_action` and
`task.finish`. (Two more — `desktop.attach_file`, `task.needs_person` — make
thirteen in the code's own list.) There is no evaluate, no file read and no
raw request, and no path from anything a model says to a script that runs in a
page: the only inspection code that runs in a controlled view is
`observe.mjs`, which is versioned host code. The shell is the one deliberate
exception and it exists only in controller mode, where the container is the
sandbox: `vela/terminals.py`, with the `terminal_*` tools in
`vela/agent_runs/tools.py`. Everywhere else the no-shell rule stands.

**An observation is two halves.** `view` is what Vela knows — the view and
runtime identities, the URL, the viewport and the device pixel ratio. `page` is
what the page said about itself and is marked `untrusted: true`. Keeping them
apart is what stops an instruction in a button label arriving as though Vela had
said it. Both are bounded: 120 controls and 6000 characters of text per frame,
12 frames, names clipped, and a password field's value never read back.

**A control reference belongs to one observation.** References look like
`f1:e7` and mean nothing outside the observation that issued them. The worker
holds real element handles for the current observation and writes nothing into
the page to mark them. An action names the observation it was decided from; a
replaced observation is refused, and so is a control that has since been
removed, hidden, disabled or *renamed* — a button that now reads "Delete
everything" where the agent was shown "Save note" is a different control as far
as a run is concerned, and the answer is to observe again rather than to guess.

Observations are invalidated by navigation, by a viewport change, by the control
epoch changing hands, by the view closing and by any action that touched the
page. Waiting is the one thing that does not spend one, because it touches
nothing — and it is the one tool that may run before the first look, which is
when waiting for a view to be ready is most useful.

**Keys are an allowlist**, in `input.mjs`: Enter, Tab, Escape, the arrows, the
editing keys and six Control combinations. No function keys, no Meta, no Alt,
nothing that reaches the browser or the window manager rather than the page.
Text is capped at 4000 characters and rejected if it carries control characters;
a scroll moves at most 4000 pixels; a wait ends within 15 seconds whether or not
its condition arrived, because a timeout is an answer.

**Coordinates are CSS pixels in the viewport the observation recorded.** Device
pixel ratio is reported so a caller can reason about rendering, and is
deliberately not applied to input: a tool that multiplied by it would click at
twice the intended place on a dense display.

**Named actions are preferred over clicking a form.** `app.invoke_action` goes
through the same `Actions` service a person's click does, on the agent path
added for it (`invoke_for_agent`), with a caller id of its own so its receipts
are its own. A repeated request key returns the first result instead of doing
the work twice. It is not a shortcut past permission: the grant is required
inside the write's own transaction, bound to the desktop, the run, the
installation, the manifest fingerprint and the exact request digest.

**Nothing here is a second way into an effect.** An agent clicking Save in an
app's own window reaches the same bridge route, the same session and the same
grant check a person's click does — `tests/test_agent_tools.py` exercises exactly
that and asserts the stored data is unchanged when nothing granted it.

**A run that is getting nowhere is stopped.** Five identical observations of one
view in a row end with `no_progress` and the reason. The fingerprint covers the
address, the controls and the length of the text but not the text itself, so a
clock ticking in the corner does not count as progress.

### Changes that wait for a person

`vela/agent_runs/approvals.py` holds every pending question and what became of
it. In memory, deliberately: a pending approval that survived a restart would be
authority for an effect whose run, view and browser are all gone.

The shape is one decision made in four places, and it is worth reading in that
order:

1. **`Desktops.effect_guard` opens the question.** When an agent holds no grant
   for an effect, the answer is not automatically no. It reads the grant once
   outside the transaction — only to decide whether this needs asking — opens a
   pending request described from the request itself, and returns an `authorize`
   that asks again *inside* the write's transaction and raises `ApprovalPending`
   if there is still nothing. Nothing is written while a question is open.
2. **The route answers 202.** `ApprovalPending` is not an `AppServiceError`: a
   failure and a question are different answers, and an app told "failed" learns
   to give up on the thing it should be waiting for.
3. **The host bridge waits.** `web/src/bridge/host.js` holds the app's request
   open, tells the app with `vela:pending`, polls the app-scoped status route,
   asks for more time as the deadline nears, and — once the state is
   `approved` — runs *the same operation again*. The retry is the point: the
   effect commits through the ordinary path, with the grant checked where it
   always is. Approving issues a grant and nothing else.
4. **Only the owner resolves it.** `POST /api/desktops/{id}/approvals/{id}` is
   hub-authenticated and on the desktops router, which no app session and no
   managed browser can reach.

The summary is built from the request, never from anything the agent said about
it — a model describing its own effect would be a model writing the sentence
somebody makes their decision from. `changes()` diffs the stored document
against the proposal to a bounded depth and count; past those bounds it says how
much changed rather than listing part of it and implying that is all. Values
under a field whose name suggests a secret are described by their shape and
never repeated, because a prompt is read by a person and may be screenshotted or
read aloud.

Cancellation is final and comes from five places: a closed window
(`close_view`), a stopped run (`revoke_run`), a changed policy (`save_policy`),
the agent being turned off (`disable_agent`) and the app itself giving up
(`/abandon`). A decision arriving after any of those resolves nothing.

The approval's own grant is short — two minutes for "approve once", an hour for
an explicitly scoped "and next time too" — and the one-off is bound to the exact
request digest while the scoped one deliberately is not. They are different
decisions and never the same button.

### Tasks the server carries out

`vela/agent_runs/supervisor.py` holds the loop, and it holds the `asyncio.Task`
that runs it. That ownership is the point: closing the dashboard, losing the
network or switching desktops does not touch a run. The HTTP handlers observe.

| Location | Responsibility |
| --- | --- |
| `vela/agent_runs/supervisor.py` | The queue, the loop, control transitions and the completion check |
| `vela/agent_runs/store.py` | Runs and numbered events on disk, and what a restart does to them |
| `vela/agent_runs/budget.py` | Steps, model requests, working time, no-progress and output bounds |
| `vela/agent_runs/model.py` | The Ollama adapter, its capability checks and the system prompt |
| `vela/agent_runs/service.py` | What the API calls |
| `scripts/evaluate-agent-model.py` | A real model against a real browser, reported per attempt |

**The loop.** Ask the model for one typed step, check the name against the
declared surface, dispatch it, compare the result with what was claimed. A tool
refusing is a normal part of that: the refusal goes back as a tool message with
its reason, because a model told "that control is gone, observe again" can do
something useful and a model told nothing repeats itself.

**Budgets stop time when the run is not working.** `activeSeconds` is measured
in explicit intervals, so waiting for an approval or for a pause costs the run
nothing. Charging a person's thinking time against a task's budget would mean a
slow human ends a task. Steps, model requests and a run of fruitless steps are
counted separately, and each limit ends the run with a sentence naming it.

**A restart is honest about what it interrupted.** `RunStore.reconcile()` runs
on the way up and moves every nonterminal row to `interrupted`, because a row
saying `running` in a database with no loop behind it is a lie. Queued work
stays queued and waits for the person: resuming from a stored instruction would
mean repeating real-world effects nobody re-approved.

**Approvals pause the run rather than failing it.** A tool that raises
`ApprovalPending` moves the run to `waiting_approval`, suspends the budget,
releases the model slot and polls. On approval the *same* call is dispatched
again — the same decision, finally allowed to happen. On a denial or an expiry
the reason goes back to the model as a tool result and the run continues.

**Fair scheduling.** Two runs at once across the server, one model request at a
time. Ask is deliberately not behind that semaphore: a person waiting for a
reply must never queue behind an agent's hundredth step.

**Completion is checked against receipts, not prose.** `task.finish` takes a
`changed` boolean; if it claims a change and no committed effect backs it, the
finish is refused with a reason, and after three refusals the run ends rather
than spending its whole budget saying the same thing. The `changed` recorded in
the result always comes from the receipts, so a summary that reads like a change
sits beside a flag that says otherwise.

An earlier version of that check looked for words like "created" in the summary.
A real evaluation run showed why that is wrong: a model reporting "no notes have
been created" was refused for a change it was explicitly saying it had not made,
and repeated itself until the step budget ended the task. Prose is not a claim.

### The Agent window

| Location | Responsibility |
| --- | --- |
| `web/src/desktops/AgentWindow.jsx` | The composer, the queue, the controls and the results |
| `web/src/desktops/AgentSetup.jsx` | The four setup questions, with real capability checks |
| `web/src/desktops/ApprovalCard.jsx` | The owner's answer to one pending change |
| `web/src/desktops/TaskActivity.jsx` | Events as plain sentences |
| `web/src/desktops/useAgentEvents.js` | The cursor-recovering reader |
| `web/src/desktops/useAttention.js` | One small answer for every agent desktop, for the rail |

It renders inside a `WindowFrame`, alongside app windows, and is deliberately
**not** an app: it is first-party owner chrome. Nothing in the agent's browser
can see it or reach the routes behind it, which is what makes "only owner
controls resolve approvals" a fact about the system rather than a claim about a
page. `DesktopViewHost` renders it for a view of kind `agent`.

**Nothing on this screen is invented.** There is no progress percentage — a task
does not know how many steps it needs — no hidden reasoning, and no summary
presented as an outcome. A result's "Nothing was changed" line is read from the
receipts, so it sits under a summary that reads like a change and contradicts it.

**Events are read, never owned.** `useAgentEvents` polls with the cursor it
already has, faster while something is happening and not at all while the tab is
hidden. On a replay gap it says so and shows the task snapshot rather than a
partial list that reads like the whole story.

**Notifications are rare by design.** One line when a task ends or when one needs
the person, through the ntfy channel they already configured, under an
`agent_tasks` toggle beside the existing ones. A task the person stopped
themselves sends nothing — they already know. A delivery failure is logged and
never affects the task.

**A dropped app is context.** `application/vela-app` becomes a removable chip. It
does not submit the instruction, install anything or widen what the desktop may
use; those remain the owner actions they already were.

### Watching, and taking over

| Location | Responsibility |
| --- | --- |
| `vela/agent_runs/control.py` | The one writer lease, and the checks on a point and a frame's age |
| `vela/agent_runs/viewer.py` | Frames, the takeover transition, and human input — including a terminal's text frame and a person's keystrokes into it |
| `vela/terminals.py` | The controller-mode terminal: the pty, the workspace-rooted environment, the bounded scrollback, and the lifecycle that takes every shell down with its desktop |
| `web/src/desktops/RemoteView.jsx` | The picture, passive until control is taken |
| `web/src/desktops/input-coordinates.js` | Displayed box → view coordinates, and the key allowlist |

**A frame is of one view, never the desktop.** The whole-desktop capture that
would be easier to build is the one that must not exist: it would contain the
owner's approval prompt, and handing the agent's viewer a picture of the control
that authorizes the agent is a mistake that is only obvious afterwards.
`captureFrame` is scoped to a page and nothing widens it.

**Frames are fetched, not linked.** An `<img src>` cannot carry the hub bearer,
and putting a credential in a URL to work around that is how a token ends up in
a log. `frameBytes` fetches through `hubFetch` and hands back a blob URL the
component owns. The bytes are served `no-store, private` and are never static
files.

**Watching is passive.** A click does nothing until control has been taken.

**Taking over is three steps in one order**, and the order is the whole thing:
dispatch stops, the control epoch changes, and only then is the lease issued.
Issuing the lease first would leave a window in which a command the agent sent a
moment ago arrives while a person is typing. Changing the epoch invalidates
every observation the run was holding, which is why resuming forces a fresh
look.

**One writer, decided by a lock.** `Leases.take` refuses the second request
under the same lock that grants the first, so eight simultaneous requests
produce one writer and seven refusals — `test_viewer.py` runs exactly that with
a barrier. Other viewers can always see who holds control.

**Giving control back is not resuming.** A person may release because they are
finished or because they are leaving; an agent that started typing again because
a connection dropped would be an agent nobody asked to continue. The run stays
paused, and `control` refuses to resume while anybody still holds the lease. A
closed tab is covered by the lease timeout rather than by a release request from
a page being torn down.

### Windows, panes and the warp

| Location | Responsibility |
| --- | --- |
| `web/src/desktops/window-state.js` | Every rectangle: clamping, cascading, maximizing, split halves, and the 720 px threshold below which a split is drawn one pane at a time |
| `web/src/desktops/window-writes.js` | What was done to each window on its way to the server, and which answers are still news |
| `web/src/desktops/snap.js` | What a drag near an edge means, and the layout patches for snapping, swapping, leaving and vacating |
| `web/src/desktops/SplitDivider.jsx` | The handle: pointer, keyboard, one revisioned save on release |
| `web/src/desktops/EmptyPane.jsx` | A pane whose member left, and the picker that fills it |
| `web/src/desktops/app-reference.js` | The typed drag payload: an app's identity, never its contents |
| `web/src/desktops/motion/genie-preset.js` | `vela-genie-v1` — the one place the numbers live |
| `web/src/desktops/motion/genie-geometry.js` | The band arithmetic, with no canvas, clock or React in it |
| `web/src/desktops/motion/motion-state.js` | Generations, reversal, and settling on cancellation |
| `web/src/desktops/motion/frame-source.js` | Whether a window can be warped at all, and the frame if it can |
| `web/src/desktops/motion/GenieOverlay.jsx` | Canvas 2D, DPR-scaled backing store, CSS-pixel geometry |

**The preset is one frozen object.**

```js
{ preset: 'vela-genie-v1', durationMs: 480, neck: 10, swoopPx: 150 }
```

`neck` is dimensionless: `lead = clamp(neck / 100, 0.06, 0.92)`, which is 0.10
for the approved value, and it is the fraction of the duration by which bands
nearer the icon start ahead of bands further from it. That stagger is the neck —
there is no separate curve for it. `swoopPx` is 150 CSS pixels at the 1440-wide
reference composition and scales down proportionally on a narrower screen.

The prototype this came from carried swoop 10 in its metadata, its draw fallback
and its displayed timing. If you change any of these numbers, change them here;
the renderer, the geometry, the tests and the documentation all read this object,
and a test that only read the label would pass while the motion was wrong.

**The decision happens before the decoration.** `useWindowMotion.animate` applies
the layout change first and only then asks whether a frame is available. Every
way capture can fail therefore costs an animation rather than a window, and
nothing about minimizing touches an app's process, its bridge session or an
agent's task.

**Capture is a capability question, not a promise.** A browser will not hand this
page the pixels of a cross-origin app frame, and Vela will not request screen
recording or relax an app frame's sandbox to get them. `capabilityFor` answers
`remote` for a view the managed browser renders — Vela's server already takes
authorized frames of those — and `fallback` with a reason for everything else.
Do not add the prototype's sample textures as a substitute.

**Cancelling settles to the decision.** A hidden tab stops delivering animation
frames, so lifecycle completion cannot wait for the last one. `cancelMotion`
applies the state the intent asked for and takes a new generation, which is what
stops a stale completion hiding a window that has since been restored.

**Human input is bounded like the agent's.** The same key allowlist, the same
text limits, the same refusal to reach past the page — being a person does not
turn Ctrl+W into a page interaction. A click is checked against the size of the
frame it was decided from and refused if that frame is more than ten seconds
old. Coordinates stay in CSS pixels; the viewer undoes its own scaling, and the
device pixel ratio is reported rather than applied. Vela never reads the host
clipboard and does not ask for permission to.

### Evaluating a model

Deterministic fixtures establish that the machinery is correct. They say nothing
about whether a given model can decide what to do, which differs by model and by
machine. That question has its own script:

```bash
python scripts/evaluate-agent-model.py --model qwen3:8b --attempts 5 --json report.json
```

It starts a Vela on a disposable data directory, installs the Notes fixture,
converts a desktop and gives the model small tasks through the ordinary API,
then reports per attempt with the failure type. `claimed_but_not_done` is its own
outcome and not a success: the check is what the desktop looks like afterwards,
not what the run said about it. Nothing it does touches an installed Vela.

### For app developers

Nothing about an app changes for Phase 6. An app running in an agent's window is
told it is one — `view.chrome` is `agent` — and is otherwise the same app with
the same bridge and the same capabilities.

Two things are worth designing for:

- **Label your controls.** Observation resolves a control by its accessible
  name, in the order `aria-label`, `aria-labelledby`, an associated `<label>`,
  `placeholder`, `title`, `alt`, `name`, then its text. A button whose only name
  is an icon is a button an agent cannot address, and a control whose label
  changes while it is on screen is one the target check will refuse to touch.
- **Declare actions for what matters.** A named action is validated, receipted
  and replay-safe; a form an agent clicks through is none of those. Anything an
  agent could reasonably be asked to do is better expressed as an action.

An app's own writes still pause at the effect boundary. Until delayed approvals
land, an app that expects a write to complete within the bridge's ten-second
timeout will see a refusal rather than an indefinite wait when no grant covers
it.

## Container build

The root `Dockerfile` builds the dashboard with Node.js 22 and packages it with
the Python server. No sibling repositories are needed. Build with:

```bash
docker build -t vela:local .
```

Run `python -m unittest discover -s tests` for container configuration and proxy
authentication regressions, then smoke-test the image with a disposable volume
and an HTTPS reverse proxy. Follow the [ServerKit settings](SERVER.md#serverkit),
publish port 7700 to loopback only, verify sign-in and the Library, and recreate
the container with the same test volume to verify persistence. Never use an
installed user's data for this check. The health endpoint alone does not verify
the proxy configuration. Native apps needing Node.js or other system packages
require extending the runtime image.

## Build a server download

From the activated environment, after building the dashboard:

```bash
pip install -r scripts/requirements-build.txt
python scripts/build-server.py
python scripts/test-server-bundle.py
```

The archive and SHA-256 file appear under `.local/releases/`. The bundle
contains the Python runtime, backend, SDK/schema snapshots and built dashboard.
`psutil` (BSD 3-Clause) is bundled for the desk's System and Volume widgets; it
is imported lazily and collected through an explicit `--hidden-import`, so
`python scripts/test-server-bundle.py` asserts `/api/system/metrics` reports
`available: true` rather than letting a bundle without it pass quietly.
No sibling repositories are required. The existing `__file__`-relative asset
paths work inside the bundle as described in the
[PyInstaller runtime documentation](https://pyinstaller.org/en/stable/runtime-information.html).

Build each OS download on that OS. The **Release Vela Server** GitHub Actions
workflow builds and smoke-tests Windows, Linux and macOS on native runners.

On Windows x64, install [Inno Setup 6](https://jrsoftware.org/isdl.php) to build
the installer from the same bundle:

```powershell
python scripts/build-windows-installer.py
python scripts/test-windows-distribution.py
```

Set `ISCC_PATH` if the compiler is outside its normal installation directory.
The setup EXE and checksum also appear in `.local/releases/`. Windows uses the
existing `docs/images/logo.png`, converted into a multi-resolution ICO during
packaging. Its tray dependencies are included by `requirements-build.txt`.
The PyInstaller console is hidden on double-click and retained when launched
from a terminal; `--no-tray` provides the foreground server mode.

The Windows distribution check verifies embedded logo/version resources, real
tray startup and graceful shutdown, installation, upgrade, sign-in cleanup and
data preservation on uninstall. It uses disposable data, a separate installer
identity and startup value, and no Start/desktop shortcuts.

## Development and automatic releases

1. Push work to `dev` (or merge a feature PR into `dev`). Keep user-facing notes
   under `Unreleased` in `CHANGELOG.md`.
2. Open a PR from `dev` into `main`. Review the changes and let Checks pass.
3. Merge the PR. The push to `main` automatically runs **Release Vela Server**.
4. After all three platform builds and smoke tests pass, the workflow publishes
   a GitHub Release with a Windows setup EXE, all three portable archives and
   their SHA-256 files attached. Windows installation checks must also pass.

No manual tag or asset upload is needed. The first release uses the current
server version; later releases increment the latest patch unless a larger
version is set in source. A manual workflow run on **main** can provide an
explicit `MAJOR.MINOR.PATCH` version, or leave it blank for automatic selection.
A manual run from another branch cannot publish a release.

Version metadata and Unreleased notes are stamped consistently into all builds.
After successful builds, the workflow commits that metadata to `main`, creates
the annotated version tag, uploads the complete asset set to a draft, and makes
the release public. The bot commit skips CI to prevent a release loop. Sync
`dev` with `main` after a release to pick up the version and changelog update.

Failed platform builds do not create a public release. Retry a failed run to
resume the same version after a tag was created; already-published assets are
left unchanged. If `main` advances during the build, that stale run refuses to
update it; use the run for current `main`. The workflow serializes release runs.

Only the publishing job requests `contents: write`; no personal access token
is required. If branch rules disallow the release bot's metadata commit to
`main`, the push will fail explicitly. Configure those rules deliberately—do
not disable branch protection as a workaround in the workflow.

Windows has a per-user installer and tray controls with optional start at sign in.
macOS/Linux currently use portable archives. Code signing, macOS notarization
and background system services are not implemented.

### Ship the agent desktop runtime in a download

`scripts/build-server.py` adds `scripts/browser-worker/` — its sources, its
`playwright-core` install and its `provenance.json` — to the bundle, and copies
that package's licence and notices into `third-party/playwright-core/`.

**The Chromium build is deliberately not in the download.** It is a few hundred
megabytes and lives in a per-user cache the runtime manages, so a copy inside
every Vela download would multiply the size of the download for something most
machines already have one of. What ships instead is the pinned version and the
revision it needs, and a Vela without the browser says which command fetches it.
The one thing a packaged Vela must never do is download "whatever Chromium is
current" while somebody is waiting for a task.

`provenance.json` carries a SHA-256 digest of the worker source files. Server
and Desktop check that record against the exact files being packaged. Even a
change in line endings can invalidate a record copied from another checkout.
If the check fails, run `python scripts/setup-browser-worker.py --skip-browser`
in the checkout you are packaging, then rebuild. The runtime still accepts
older installations that predate the digest and checks it when present.

Building without the runtime installed still produces a working download; it
prints `This download cannot run agent desktops: …` and the feature reports the
same reason in the dashboard. Run `python scripts/setup-browser-worker.py`
before building a release.

`scripts/test-server-bundle.py` checks the packaged server for all of it: that
the provenance shipped, that the digest matches, and that an unavailable runtime
says which command to run. Where the browser build happens to be present on the
build machine it goes further and converts a desktop for real.

### Supported platforms

Say what was actually run. A successful Windows check is not evidence about
macOS or Linux, and the honest thing is a narrower matrix rather than a wider
claim — record the platforms in the release notes as they were tested, not as
they are expected to behave.

Vela updates itself from these releases. A running server asks GitHub once a
day which release is newest, downloads the asset matching how it was installed,
verifies it against the published `.sha256` sidecar, backs itself up, and then
hands over to a small script that replaces the files and starts Vela again —
because a process cannot overwrite what it is running from. The Windows
installer path runs the new setup exe with the same silent flags
`scripts/test-windows-distribution.py` verifies; the portable and tarball paths
move the install directory aside as `.previous` and swap the new one in, which
is also what a rollback moves back. Source checkouts and containers are told to
update the way they actually update. `VELA_UPDATE_API` points the checker at a
local asset server, which is how both distribution checks exercise the path
without touching a real release.

## Build the Windows Desktop installer

The first-party launcher, packaged UI, device runtime and installer live in
`desktop/`. Use a clean Windows x64 checkout, current stable Rust with MSVC
build tools, Microsoft Edge WebView2, Chrome, Python 3.12 and Inno Setup 6.
Complete the server build preparation above, including the dashboard,
both worker setups and pinned Node runtime. Run from the repository root.

`./desktop/scripts/check-webview2.ps1` checks for the installed
[WebView2 Runtime](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution).
On a GitHub-hosted Windows runner, the workflows use `-ProvisionRunner` to
install a missing runtime after checking the Microsoft installer signature.
Local builds leave the installed runtime alone.

```powershell
python desktop/scripts/build_devices.py .local/desktop-bundle
python desktop/scripts/build_installer.py .local/desktop-bundle .local/releases
```

Choose a fresh bundle directory. The first command tests a packaged two-device
session with disposable profiles before producing the user executable. The
second installs the payload in a temporary folder, checks every file, then
verifies that reinstalling repairs a changed dashboard and README. It checks
that uninstall removes all packaged files and preserves an unrelated file
before creating the per-user installer and its checksum. The test build skips
Start menu shortcuts, uninstall registration and application launch. Test a
real upgrade and those integrations in a clean Windows account with Desktop
closed.

The Windows checks retain a preview artifact. Only the reviewed release
workflow publishes the installer alongside all Server downloads. The fixed
Desktop filename is distinct from the suffix used by existing server
updaters. Keep Vault, Images and OS experiments out of the release assets.
