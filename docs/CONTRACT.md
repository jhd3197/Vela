# Vela Core Contract

This document is the single source of truth for how the Vela backend, frontend,
and apps fit together. Backend and frontend are built against this contract.

## Overview

Vela (Virtual Environment for Local Apps) is an open-access, browser-based hub
for discovering, installing, and running apps **locally** on the user's machine.

- **Backend**: Python + FastAPI, serves the REST API and (in production) the built frontend.
- **Frontend**: React (Vite) SPA in `web/`, built to `web/dist/`, served by the backend at `/`.
- **Apps**: self-contained folders with an `app.json` manifest. Available apps ship in `apps/`;
  installed apps live in the user's data dir.

## Ports

- Backend API + static hosting: **7700**
- Vite dev server: 5173, with a proxy forwarding `/api` AND `/apps` to `http://localhost:7700`

## The Hub Is the Environment

The hub is not a control panel that kicks users to `localhost:PORT`. Apps live
inside the hub. Legacy v1 views share its origin; v2 embedded documents have
opaque sandbox origins:

- **Process apps**: when running, the hub **reverse-proxies** `/apps/{id}/` â†’
  `http://127.0.0.1:{port}/`. Paths, query strings and request bodies are
  forwarded, a body with its `Content-Length`. Hub cookies, authorization,
  hop-by-hop headers and upstream Set-Cookie are stripped; responses stream back.
  When the app is not running, `/apps/{id}/` returns
  409 `{"detail": "app {id} is not running"}` (process apps) or
  404 `{"detail": "app {id} is not installed"}` (web apps not yet installed).
- **Web apps**: served statically at `/apps/{id}/` (unchanged from v1).
- **Embedded `url` is `/apps/{id}/`** â€” launch responses, app
  summaries, status. The underlying `port` still appears in status/launch for
  debugging, but the UI never sends users to it directly. External views report
  their HTTPS destination; headless views report `null`.
- **Embedded view**: the hub shell renders apps at frontend route `/app/{id}`
  (singular). Presentation follows `view.chrome`, with a host-owned return control
  outside the iframe. Stop is separate from closing the view.

## Versioned app contract

### Host-owned connected web apps

The hub can register an existing HTTPS service without importing a package.
These registrations live in the `connected_web_apps` table in `app-data.sqlite`.
They are **not manifest v2 entries**: the portable schema and SDK remain unchanged.
IDs use `web--<uuid hex>`, which cannot collide with a valid manifest's slug.

| Endpoint                                                           | Authorization and behavior                                                |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `POST /api/web-apps`                                               | Hub bearer; `{name, url, color?}` creates a registration (201)            |
| `PUT /api/web-apps/{id}`                                           | Hub bearer; `{name, url, color?, revision}` updates the reviewed revision |
| `DELETE /api/web-apps/{id}`                                        | Hub bearer; `{revision}` removes only the registration                    |
| `GET /api/apps`, `GET /api/apps/{id}`, `GET /api/apps/{id}/status` | Hub bearer; includes connected app summaries                              |

Stale update/removal revisions return 409; missing records return 404. Names are
limited to 80 characters, addresses to 2048, icon colors to six-digit hex and
registrations to 200. Validation allows unambiguous HTTPS URLs without credentials;
the hostname must differ from the hub. The browser rechecks against its actual
hostname, including when the hub address changes. No server-side URL fetch, DNS
lookup or proxy is performed.

Summaries have `kind: "connected-web"`, `schemaVersion: null`, `runtime: "connected"`,
`view: {surface: "connected", chrome: "hub", url}`, `installed: true`,
`running: false` and no capabilities. `installed` means the connection is saved;
`running` does not claim upstream availability. Engine installed counts include
registrations; running counts do not. Package lifecycle and app-session endpoints
do not accept these records, and the assistant has no upstream data access.

The host renders a script-free `srcdoc` wrapper with a restrictive CSP whose
`frame-src` is exactly the saved origin. Its child iframe preserves the service's
origin, with scripts, forms, downloads and sandboxed popups permitted. Top-level
navigation and popup sandbox escape are not allowed. Cross-origin redirects are
blocked. No bridge, app bearer or hub bearer is supplied to either frame. Host
referrers are suppressed; subsequent navigation within the service uses its own
referrer policy. Upstream frame policies and browser cookie policies still apply.
The host always offers browser fallback; iframe load events cannot reliably prove
that an upstream service is available or successfully rendered. These summaries
are host-owned, so the hub renders them inside its own rail and contextual
header (`chrome: "hub"`), with edit, reload and open-in-browser controls in that
header. This presentation choice never reaches into the service's own document.

### Managed web apps (`schemaVersion: 3`)

A third app profile, beside SDK packages and saved connections. A **managed web
app** is an existing self-hosted HTTP server that Vela installs, runs as a local
native service and publishes on a hostname of its own. It is validated against
[managed service manifest schema](../vela/assets/manifest-v3.schema.json)
(canonical source: `vela-contracts`). v1 and v2 manifests are unchanged, and a
Vela that predates this profile refuses `schemaVersion: 3` with
`unsupported manifest schema version`, which is the intended fail-closed answer.

| Field | Implemented values |
| --- | --- |
| `compatibility.managedService` | Must equal the host revision (currently `1`); any other value is refused by name |
| `source` | `upstream` HTTPS URL and `license` required; optional `homepage`, `licenseFile`, `notes` |
| `service.trust` | `trusted-native` only |
| `service.artifacts[]` | One per `os` (`windows`/`macos`/`linux`) **and** `arch` (`x64`/`arm64`/`armv7`); `format` `zip` or `tar.gz`; `sha256` and exact `size` required; `file` (inside the package) or `url` (HTTPS), never both |
| `service.command.args` | Argument vector, no shell; placeholders `{port} {host} {dataDir} {codeDir} {appId} {publicUrl}` only |
| `service.environment` | Reviewed non-secret values added to a minimal environment; same placeholders |
| `service.endpoint` | `protocol: "http"`, `bind` loopback, `basePath`, `websocket` (`unsupported` by default) |
| `service.readiness` | `path` required; `expectStatus` (default `[200]`), `startTimeoutSeconds`, `intervalSeconds` |
| `service.lifetime` | `startWithVela` suggestion, `stopTimeoutSeconds`, bounded `restart` policy |
| `service.data.directory` | One relative directory under the app's own storage |
| `view.surface` | `managed-web`; `view.embedding` is `auto` or `external` |
| `integration.sdk` / `.agent` | `false` only |

Install, migration and repair hooks are not expressible. A managed app receives
no bridge session, app storage, actions, widgets or agent access, and `/apps/{id}/`
does not serve it.

**Selection and review.** The host picks the artifact matching both its OS and
its CPU; no combined `posix` target exists, and an unmatched target refuses
before anything executes. The archive is downloaded or read, verified against
`sha256` and `size`, and extracted *before* the review is shown, so approval
names a digest of bytes already on disk. Committing re-measures the staged tree
and refuses a mismatch. Archive members are refused if they are links, special
files, encrypted, colliding, nonportable, or resolve outside the destination.

**Lifetime.** User intent (`running`/`stopped`, `startWithVela`) is stored
separately from observed state (`stopped`, `starting`, `ready`, `failed`) and
from the current exclusive operation (`install`, `update`, `backup`, `restore`,
`rollback`, `remove`, `erase`). Readiness is the declared HTTP probe, never an
open socket. Process ownership is the PID plus a creation-time token; a record
without one is never signalled. An explicit Stop survives a restart. Crash
restarts back off and run out, and the reason is kept.

**The gateway.** `vela/managed/gateway.py` is ASGI middleware in front of
everything. A request whose `Host` is under an app domain is answered there and
never reaches Vela's auth layer or routers; a name under the domain with no app
behind it answers 404 rather than falling through to the dashboard. Entry is a
one-use, 30-second launch ticket bound to the app, its install generation, the
Vela session that asked and the exact host; redeeming it sets a host-only
`__Host-vela-app` cookie. Gateway cookies are stripped from what goes upstream,
a Vela bearer presented on an app host is dropped, upstream `Set-Cookie` headers
are preserved individually with `Domain` removed, and reserved names are
refused. Unsafe cross-origin requests are refused, because sibling apps share a
registrable domain and `SameSite` does not separate them. Sign-out, app lock, a
stop, an update and removal revoke sessions, including streams already open,
within one second. WebSocket upgrades are closed with `1008` and a reason.

**Embedding.** A Vela window frames the app on its own hostname, which is
cross-site with the dashboard. The gateway cookie is therefore `SameSite=None`
and the CSRF boundary is the gateway's own check rather than the cookie
attribute: a cross-site or same-site request is allowed only when it is a
top-level or frame navigation with a safe method, which also covers the
cross-site `GET` subresource that `SameSite=Lax` would have permitted through.
An application's own cookies are passed through with their policy unchanged, so
one that marks its session `Lax` or `Strict` will not stay signed in inside a
window; `view.embedding: "external"` declares that in advance, and a browser
that blocks framed cookies entirely gets a page saying so with a link to a tab.

**Data.** `data/` is never replaced by an update; only a restore replaces it,
through two renames with a safety snapshot taken first and a durable journal
that the next startup resolves before anything auto-starts. Snapshots are taken
with the service stopped and verified by tree digest. Vela's own backup carries
`managed.sqlite`, not the applications' data.

### Package manifests

Unversioned manifests and `schemaVersion: 1` normalize to the legacy runtime
rules and `{surface: "embedded", chrome: "compact"}`. The original manifest
format below describes that v1 input. V2 input is validated against
[runtime manifest schema](../vela/assets/manifest-v2.schema.json) (canonical source: `vela-contracts`).
Unknown v2 fields and unsupported versions fail closed. Installed manifests
are authoritative; an invalid installed manifest cannot fall back to catalog
metadata. All six existing app IDs remain unchanged.

The [Chat Studio fixture](../tests/fixtures/chat-fixture/app.json) is a complete v2 example.
V2 declares `compatibility.bridge: 1`, `runtime.static.entry` and/or
`runtime.process` (`trust: "trusted-native"` and OS-specific commands), plus
`view.surface`. A required process controls support/readiness even with static
assets present. Container runtimes and arbitrary wrapper protocols are not
supported. External and headless entries may declare an empty runtime object.

| Field                   | Implemented values                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `view.surface`          | `embedded`, `external` (HTTPS `url` required), `none`                                          |
| `view.chrome`           | Embedded only: `hub`, `compact` (default), `seamless`                                          |
| `view.appearance`       | Optional: `light`, `dark`, `auto` (default); the theme of the app's window title bar           |
| `view.window`           | Embedded only: `{resizable, maximizable, defaultSize}`; how this app's window behaves          |
| `capabilities.required` | `storage`, `connections`, `actions`, `widgets`, `topbar`, `surfaces`; any unknown required grant blocks validation |
| `capabilities.optional` | Known capabilities granted; others reported in `unavailableCapabilities`                       |
| `data.schemaVersion`    | Positive integer, required when requesting storage                                             |
| `data.quotaBytes`       | 1 KiBâ€“10 MiB; default 1 MiB                                                                  |
| `widgets`               | Up to 4 `{id, name, layout, size}` desk widget declarations; requires the `widgets` capability |
| `topbar`                | Up to 4 `{id, label, items}` top bar menus; requires the `topbar` capability                   |

#### The shape of an app's window

An app opened on the desk gets a window. `view.window` is where it says what
kind of window that is, and every field is optional — an app that declares
nothing gets the resizable, maximizable window every app has always had:

```json
"view": {
  "surface": "embedded",
  "chrome": "compact",
  "window": {
    "resizable": false,
    "maximizable": false,
    "defaultSize": { "width": 320, "height": 460 }
  }
}
```

`maximizable: false` removes the maximize control from the window's title bar,
stops the title bar's double-click, and is refused by the state path behind
both, so nothing else can reach a state the app said it cannot be in.
*Restoring* a maximized window is never refused: a layout saved before the app
declared itself fixed-size has to be able to come back.

`resizable: false` removes the resize grips and the offers that would resize
the window anyway — dragging it to a screen edge, and the "Move to the left /
right" window-menu items, both of which mean "be half the screen". It does not
stop the window being **moved**: being a fixed size and being nailed to one
place are different requests, and an app only made the first one.

`defaultSize` is in CSS pixels and seeds the window the first time it opens. A
place the window has since been put always wins — a declared size seeds a
window, it does not re-seed it every time the desk is drawn — and the size is
still clamped to the screen actually in front of the user. Width is 240–20000
and height 160–20000, which is exactly the range the desk's own geometry
accepts, so a size the schema allows cannot be one the desk refuses.

Only an embedded surface may declare `view.window`: an app that opens outside
Vela, or has no view at all, has no window to describe. Unknown fields inside
the block fail validation like any other, so an app built against a later
schema is refused here rather than half-honoured.

`hub` and `compact` both give the app a **title bar** of its own beside the
rail (see the app-window bullet under Frontend Expectations); `seamless` renders
no bars and retains a 44px-or-larger Vela menu outside the app. The seamless
menu can return, close, show the compact bar (which is that title bar), pin the
app, add its widget to the desk, reach App settings, or stop a managed process.
`view.appearance: "dark"` draws the title bar in the dark tokens whatever the
hub theme is, so a dark app is not topped by a light strip; it does not change
the `theme` reported to the app. A user compact preference persists per app.
Failed loading retains host controls.
The host reports viewport dimensions, insets and its control rectangle to the
SDK; apps should avoid that rectangle. `viewport.width`/`height` are the frame's
own box, `visualHeight` is how much of that box is on screen, and `insets` are
the parts of the frame the browser is not showing — browser chrome, a device
safe area or an open keyboard — expressed in the frame's own coordinates, not
the host's. A frame the host has already sized to the visible area therefore
reports zero insets, so an app never subtracts the same keyboard twice. Inside a
frame `env(safe-area-inset-*)` is zero and the frame's visual viewport describes
the frame, so these values are the only source. Closing never implies stopping.
Unsaved work supports save/discard/cancel and a save timeout. Native page
unload uses the browser's confirmation.

Every v2 embedded document uses `sandbox="allow-scripts"` and response CSP
`sandbox allow-scripts`, without `allow-same-origin`. Each document has an
opaque origin. It cannot read the hub DOM, localStorage, cookies, or APIs.
Direct fetches, native form submission, service workers and nested frames are
disabled. Public static assets permit CORS for loading inside opaque views;
authenticated APIs do not. The host bridge checks message source, `null`
origin, protocol version and a per-view random nonce. It allows only declared
storage, connection, action and navigation operations; a caller's app ID is never used as identity.

The SDK package (`vela-sdk`) exposes `Vela.ready`,
`storage.read/write`, context updates, navigation and unsaved-work reporting.
`_vela/sdk.js` is served by the engine beneath the installed app URL. Runtime
and SDK package versions are separate from manifest schema version 2 and
bridge protocol 1. No package has been published.

### Authentication and app storage endpoints

The hub obtains a process-lifetime bearer from `GET /api/session` with
`X-Vela-Bootstrap: 1`. Bootstrap accepts only a loopback peer and loopback Host,
same-origin requests (plus explicit localhost Vite origins on 5173), and rejects
opaque/cross-site origins. This default mode is a **local-user trust boundary**.
Opt-in HTTPS uses the password login described below. The frontend retains the token in memory and refreshes on 401.
The token never enters app frames, URLs, localStorage or service-worker caches.

All hub `/api/*` endpoints require the hub bearer except health, session
bootstrap, login/logout and public app icons. The hub can issue an app session with
`POST /api/apps/{id}/session` for an installed v2 embedded app. The host keeps
that one-hour bearer and uses it for these endpoints:

| Endpoint                  | Result                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------ |
| `GET /api/app/storage`    | `{value, revision, schemaVersion}`; missing document has `null` value and revision 0 |
| `PUT /api/app/storage`    | `{value, revision}` body; returns the saved document at revision + 1                 |
| `DELETE /api/app/session` | Revokes that bearer                                                                  |

An app bearer cannot access hub settings, app catalogs, lifecycle operations,
or another app's session. Extra write fields are rejected. Identity and grants
come from the server-side session. Storage requires the `storage` grant;
conflicts and schema mismatches return 409, quota overflow 413, missing grants
403, and invalid/revoked/expired tokens 401. Clients must explicitly reconcile
conflicts; unconditional writes are not supported.

SQLite transactions persist identities and documents separately from installed
code in `app-data.sqlite`. Uninstall revokes sessions and deactivates identity,
while retaining app data; reinstall issues a fresh identity. Backups snapshot
the database with SQLite's backup API. The engine provides the legacy import
and app restore operations below. Executable schema migrations, offline
synchronization and whole-engine live restore remain later work.

**Legacy v1 apps remain trusted same-origin code** pending deliberate browser
data migration. Native runtimes execute with the user's privileges even when
their UI uses the v2 browser sandbox. See [the security boundaries](../SECURITY.md#current-boundaries).

#### Changes that wait for the owner

An app running on a desktop an agent is working in reaches the same endpoints
through the same session, and a change it makes may need the server's owner to
agree to it. That decision is a person walking back to their computer, not a
slow response, so the effect becomes a question instead of a failure.

| Response | Meaning |
| --- | --- |
| `202` with `{pending: {...}}` | Nothing was written. The change is described and waiting for the owner. |
| `200` | It was allowed and it happened. |
| `403` | Denied, or the app cannot wait and must be taken over by a person. |
| `409` | The request expired or was cancelled while waiting. |

The pending record carries `requestId`, `effect`, `appId`, `requestDigest`, the
plain-language `summary`, `expiresAt` and an `absoluteExpiry` that no extension
can pass. While one is open, the app's session may read
`GET /api/app/approvals/{requestId}`, ask for more time with
`POST /api/app/approvals/{requestId}/extend`, and withdraw its own question with
`POST /api/app/approvals/{requestId}/abandon`. None of those resolve anything:
approving or denying is `POST /api/desktops/{id}/approvals/{requestId}`, which
is hub-authenticated and unreachable from any app session or agent browser.

An approval is bound to the app, the installation, the manifest fingerprint, the
effect class and the digest of that exact request. Approving one change cannot
commit a different one that arrives afterwards. Cancellation — a closed window, a
stopped run, a changed policy, an app that gave up — is final: a decision that
arrives afterwards resolves nothing.

**Protocol negotiation, not a protocol bump.** The bridge protocol stays at 1.
An SDK announces `features: ['approvals']` in its `vela:ready` handshake; a host
sends `vela:pending` only to an app that announced it, and an app that announces
nothing behaves exactly as it always has. The engine records what each window
announced, so `GET /api/desktops/{id}/views` reports `canWaitForApproval` per
view — `null` until the app has said, `false` for one that cannot.

**The compatibility path for an app that cannot wait.** Apps loading the
engine-served `_vela/sdk.js` get this automatically. An app bundling an older
`@vela/sdk` copy is answered `403` immediately, with a message saying the change
needs approval and the app cannot wait for one, and its question is withdrawn
rather than left on the owner's screen. Such an app is still fully usable on an
agent desktop through two supported paths: a **declared action**, which can be
granted ahead of time in `granted` approval mode, and **human takeover**, where
a person makes the change in the window themselves.

### App data, connections and HTTPS

`data.schema` optionally names an app-local JSON Schema used on writes, imports
and restores. External schema references are rejected. `data.legacy` declares
`key` (within `vela.{id}.`), `field` and an app-local `schema`. The hub reads only
that browser key after a user action, or accepts a recovery JSON file. Import
accepts an array of uniquely identified records, deduplicates identical IDs and
values, and gives differing records with the same ID new IDs. The engine retains
the original import and its digest atomically with the write. Repeat imports of
the same copy do not duplicate records. Browser data is never deleted.

| Endpoint                                       | Authorization and behavior                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `POST /api/apps/{id}/migration/preview`        | Hub; `{value, revision}`; reports current revision, additions and conflicts                     |
| `POST /api/apps/{id}/migration`                | Hub; same body, compare-and-swap commit with recovery copy                                      |
| `POST /api/apps/{id}/upgrade`                  | Hub; one-time bundled static v1 to v2 replacement; archives the previous package                |
| `GET /api/app/storage/snapshots`               | App storage grant; own backup metadata                                                          |
| `POST /api/app/storage/snapshots`              | App storage grant; snapshot current saved document                                              |
| `POST /api/app/storage/snapshots/{id}/restore` | App storage grant; `{revision}`; validates schema, snapshots current data, writes next revision |
| `GET/PUT/DELETE /api/apps/{id}/connection`     | Hub; inspect, test/bind `{endpoint}` (ollama) or save `{secret}` (http), disconnect             |
| `GET /api/app/connection`                      | App connections grant; own binding status                                                       |
| `POST /api/app/connection/invoke`              | App connections grant; `{operation, payload}` within manifest allowlist                         |

App snapshots retain the latest 20 entries; migration originals are retained
separately. Uninstall preserves app documents and snapshots but removes the
connection binding and revokes sessions. App exports download the saved document
with its revision/schema metadata. They are portable recovery copies; uploading
arbitrary exports as live document replacements is not implemented.

There are two connection providers.

`ollama`: `connection.operations` can declare `models.list`, `models.show`, and
`server.version`. URLs are bound by the hub, restricted to HTTP(S)
loopback/private LAN IPs, and never supplied by the frame. Named calls use fixed
API paths, a five-second deadline and a 1 MiB response cap. Redirects and
credential-bearing URLs are rejected. No hub credentials are sent upstream. The
wrapper never starts, stops, pulls or deletes Ollama or its models.

`http`: one public HTTPS origin, fixed by the manifest and shown in the install
review. This is how an app uses a web API that needs a key or token:

```json
"capabilities": { "required": ["connections"] },
"connection": {
  "provider": "http",
  "baseUrl": "https://api.github.com",
  "operations": ["request"],
  "methods": ["GET"],
  "headers": { "Accept": "application/vnd.github+json" },
  "exposeHeaders": ["x-ratelimit-remaining"],
  "secret": {
    "label": "Personal access token",
    "description": "Optional. Raises the rate limit and includes private repositories.",
    "placeholder": "ghp_…",
    "header": "Authorization",
    "prefix": "Bearer ",
    "required": false
  }
}
```

- `baseUrl` is `https://` plus a DNS name and an optional port, with no path. IP
  literals and single-label names such as `localhost` are refused.
- `methods` defaults to `["GET"]`. `headers` are up to eight static values.
  Neither they nor `secret.header` may set `Host`, `Cookie`, `Content-Type`,
  `Content-Length`, `Proxy-Authorization` or hop-by-hop headers.
- The owner pastes the secret into the app's Vela settings
  (`PUT /api/apps/{id}/connection` with `{secret}`). It is stored in
  `app-data.sqlite` beside the binding. No API returns it, including to the app.
  The engine adds it as `secret.header: prefix + value`, and only while the
  manifest's `baseUrl` still matches the one it was saved for. An update that
  moves the app to another origin needs the secret saved again. With
  `required: true`, requests fail with 409 until the secret is saved.
- The app calls `Vela.connections.invoke('request', {method, path, query, body})`.
  `path` is an absolute path with no query string, no dot segments and no
  encoded separators. `query` is a flat object of at most 32 text, number or
  boolean values. `body` is JSON of at most 256 KiB, and is refused on GET.
- The answer is `{status, headers, body}`. Every upstream status, including 4xx
  and 3xx, is returned rather than raised. Redirects are not followed.
  `headers` holds only the names in `exposeHeaders`. `body` is parsed JSON when
  the response says it is JSON, and text otherwise.
- Calls have a 15-second deadline (504) and a 2 MiB response cap (502). No hub
  credentials or cookies are sent. Disconnecting removes the saved secret.
- `Vela.navigation.openLink(url)` opens an https link in a new tab through the
  host. The frame's sandbox has no popups. Links are allowed only on the
  connection's site: its host without the first label when it has more than
  two, so `api.github.com` allows `github.com` and its subdomains.

An http connection can declare `selfHosted: true` for a service whose address
the manifest cannot know — a panel on the owner's network, or one they host
themselves. `baseUrl` stays required as the placeholder/default, and the owner
sets the real address in the app's Vela settings
(`PUT /api/apps/{id}/connection` with `{endpoint}`). Two shapes are accepted:
a public https DNS URL under the same rule as `baseUrl`, or an http/https
loopback or private-LAN address (the `ollama` provider's rule) — a panel on
the same network is the usual case. Credentials, paths and query strings are
refused either way; the address is an origin and nothing more.

With a self-hosted connection, requests go to the bound address, never the
manifest's placeholder, and until an address is set every call answers 409.
The secret is bound to the exact origin it was saved for: changing the address
drops the saved secret, and it is saved again for the new one. Saving the
secret before the address exists is a 409. The status answer reports the
effective `endpoint`, `selfHosted` and `addressSet`, so settings can tell "no
address yet" apart from "no secret yet"; for a manifest-fixed connection
`addressSet` is always true and nothing else changes.

`python -m vela --set-password` stores a salted scrypt password hash in
`access.json`. LAN hosting requires `--host`, TLS `--cert`/`--key`, and an exact
HTTPS `--origin`. `POST /api/login` accepts `{password}` and requires the same
origin and `X-Vela-Bootstrap: 1`. Five failed attempts per IP within ten minutes
are throttled. The login creates a 12-hour in-memory session and a Secure,
HttpOnly, SameSite=Strict `__Host-vela-session` cookie. The cookie only bootstraps
the in-memory bearer; authenticated API calls still require bearer headers.
`POST /api/logout` revokes that client and its app sessions. Restart revokes all
sessions. There are no separate user accounts: clients share the same engine.
TLS terminates at Vela; forwarded proxy headers are disabled. See
[the server network setup guide](SERVER.md#another-device).

### Explicitly granted app actions

Apps with the `actions` capability can declare `actionRequests` entries of
`{app, action}`. Providers also require `storage` and declare unique `actions`
with `id`, `title`, `effect: "write"`, app-local `inputSchema`/`outputSchema`, and
a declarative `handler`. The implemented handler is `storage.append`: `field`
selects the provider's array, `initial` defines its empty document, and `fields`
lists input fields copied to the new record. The engine supplies `id` and
`updated`; complete data and output validation precede the database commit.
Input cannot select a raw database, field, record ID or handler.

Installing a caller does not authorize another app's action. The host lists its
exact declared requests. A grant binds source/target installation identities,
action ID and both manifest fingerprints. The grant request must include the
fingerprints reviewed by the user, rejecting a changed review. Updates and
reinstalls require a fresh grant; revocation takes effect before subsequent calls.

| Endpoint                             | Authorization / behavior                                                |
| ------------------------------------ | ----------------------------------------------------------------------- |
| `GET /api/apps/{id}/actions`         | Hub; requests, availability, permission state and reviewed fingerprints |
| `PUT /api/apps/{id}/actions/grant`   | Hub; `{app, action, allow, sourceContract, targetContract}`             |
| `GET /api/apps/{id}/actions/history` | Hub; latest 50 incoming/outgoing execution metadata entries             |
| `GET /api/app/actions`               | App session; own declared action requests                               |
| `POST /api/app/actions/invoke`       | App session; `{app, action, input, key}` with current explicit grant    |

The SDK exposes `Vela.actions.list()` and
`Vela.actions.invoke(app, action, input, key)`. Inputs are capped at 32 KiB;
admitted calls check a two-second elapsed deadline before writing. Success writes
the target document, receipt and activity entry in one SQLite transaction.
Receipts are keyed by stable source/target app IDs, action ID and retry key so
they follow retained app data across reinstalls. Authorization still checks the
current installation grant before replaying a receipt. Repeating exact input
returns the original result; different input with the same key returns 409.
Replays do not recreate records deleted or removed by rollback. Limit: 10,000
retained receipts per source app, with an explicit 429 at capacity. Activity
retains the latest 200 entries per source app and excludes input/output content.

Meals and Notes now use SDK storage. Notes declares `create-note`; Meals declares
that request and saves an outbox key/input before sending a recipe or week plan.
An interrupted send can be retried after reload. Notes uses revision checks so
its stale editor cannot erase a record appended by an action. Legacy Notes uses
the record import contract. Meals declares `data.legacyBundle` (`keys`, `field`,
`schema`, `initial`); the hub validates its namespaced browser keys and retains
each distinct bundle as an imported copy before the user applies it inside Meals.

This is a synchronous app-action broker. It runs no scripts, containers,
arbitrary network calls or native code. See
[the Meals and Notes guide](APPS.md#meals-and-notes).

### App-provided desk widgets

An app can offer the desk a small summary of itself. It never renders there:
the app publishes JSON and the host draws it with its own components, always
labelled with the app it came from. No app code runs on the desk.

Declaration lives in the manifest, so the user sees it at install:

```json
"capabilities": { "optional": ["widgets"] },
"widgets": [
  { "id": "sync", "name": "Sync", "layout": "stat", "size": "m" },
  { "id": "queued", "name": "Queued changes", "layout": "list", "size": "l" }
]
```

`id` matches `^[a-z][a-z0-9-]{0,31}$` and is unique within the app; at most four
widgets per app; `size` is `s` (1x1), `m` (2x1) or `l` (2x2). Declaring `widgets`
without the capability fails validation. The install review shows the capability
as "Show summaries on your desk" and names the declared widgets.

`layout` is one of six, and decides which fields of the summary the desk reads:

| `layout`    | Drawn as                                              | Reads                          |
| ----------- | ----------------------------------------------------- | ------------------------------ |
| `stat`      | One large number with its unit, delta and caption     | `value`, `unit`, `delta`, `caption` |
| `progress`  | A labelled bar                                        | `progress`, `value`, `unit`, `caption` |
| `list`      | Rows of label and detail                              | `rows`                         |
| `actions`   | A stat, with the app's granted actions under it       | `value`, `unit`, `delta`, `caption`, `actions` |
| `chart`     | Vertical bars, the last one strongest                 | `series`, `domain`, `caption`, `value` |
| `keyvalue`  | Label left, value right                               | `rows`                         |

`chart` and `keyvalue` were added in schema `0.5.0`, adopted by the hub as
snapshot `ca7bf862a8cad52b`. An older hub refuses them at validation with its
existing "layout must be one of" message, so an app that wants to run on both
should keep to the original four. The SDK is agnostic: `Vela.widgets.publish`
passes JSON through, and no SDK version is required for either.

A `chart` at size `s` is drawn as a line rather than as bars — one cell is not
wide enough for a row of them — so publish the same `series` either way and let
the desk decide.

The published summary is a flat JSON object of at most 4 KB. Every field is
optional — `{}` is valid and means "nothing to report yet":

```json
{
  "value": "73",
  "unit": "changes",
  "delta": "+12",
  "caption": "queued since 02:14",
  "progress": 32,
  "rows": [{ "label": "…", "detail": "…" }],
  "series": [3, 7, 4, 9, 6, 11, 8],
  "domain": [0, 12],
  "actions": [{ "action": "sync", "label": "Sync now" }],
  "attention": true,
  "badge": "73",
  "expiresAt": "2026-09-16T02:14:00Z"
}
```

`value`, `unit`, `delta`, `caption` and every row and action label are text of at
most 200 characters; `progress` is 0–100; `rows` holds at most eight
`{label, detail}` pairs; `series` holds between two and twenty-four finite
numbers (one point is a number, not a series; twenty-four is a day by the hour,
and more bars than that in a widget two cells wide is a texture rather than a
reading); `domain` is `[min, max]` with `min` below `max`, and is the range the
series is read against — without one the desk scales to the series itself, which
both flattens a series under one spike and inflates a flat one into meaningless
mountains; `actions` at most three, each naming one of the app's own actions; `attention` is the boolean the rail's dot reads; `badge` is a count
of at most three characters drawn on the app's icon in All apps — an app
with several widgets is badged once, from the first summary of its that carries
one, and a longer value is refused rather than clipped into a number that reads
wrong, so shorten it yourself (`"99+"`); `expiresAt` is an
ISO 8601 timestamp after which the desk marks the summary stale. Without one a
summary is stale after an hour, so say so when yours holds longer: a list of what
is due today is right until midnight. Nothing nests further and nothing is
rendered as markup.

| Endpoint                          | Authorization / behavior                                                                                          |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `PUT /api/app/widgets/{widgetId}` | App session with the `widgets` grant; 403 without it, 422 for an undeclared id or an invalid field, 413 over 4 KB |
| `GET /api/apps/{id}/widgets`      | Hub; every widget this app declares, each with its latest summary or `null`                                       |
| `GET /api/widgets`                | Hub; the same for every installed app, plus `grantedActions` where a summary offers actions                       |

The SDK exposes `Vela.widgets.publish(id, summary)`. Summaries are stored in
`app-data.sqlite` keyed by app id, replaced rather than accumulated, and deleted
when the app is uninstalled — unlike app data, which survives for a reinstall.
The desk merges one widget type per declared widget, named `<appId>:<widgetId>`,
renders it inside the app card chrome, shows "as of …" once a summary is stale,
and "Open <app> to update" when there is no summary yet. An action is offered only
when it appears in that app's granted actions; choosing it opens the app, because
the engine has no host-initiated action path and the desk does not act for the
user. Notes and Health are the first apps to use this.

#### What the desk shows by itself

Two widget ids mean something to the desk. They are ordinary widgets in every
other way: anybody can add them, and an older hub draws them like any other.

| `id`     | What it says                                    | What the desk does with it                                              |
| -------- | ----------------------------------------------- | ----------------------------------------------------------------------- |
| `agenda` | What is coming up, one row each: name, then when | Each row is a line on the **Today** card                                |
| `today`  | This app's own day: what is due, or a figure     | One line on the Today card: the first row and how many more, or `value` |

Give rows a `detail`. A single row without one is read as the app saying that
there is nothing: an `agenda` then shows it only when no app has anything to say,
and a `today` is left out. Set `badge` to the real count when there is more than
the rows hold, and `expiresAt` to when the day ends: a stale `today` is left out,
and a stale `agenda` says "Open <app> to see today".

A board nobody has arranged is laid out by the server each time it is read, from
the apps that have published something, the ones pinned to the rail first and the
rest by name. The Today card comes first. One app gets a large card, for a widget
of layout `list` or `keyvalue`, and a `today` is preferred for it; that app's
line then leaves the Today card. Up to two more apps get a small card, with a
list before a figure. The apps themselves follow. Nothing is chosen for an app
that has published nothing, so publish as soon as yours has loaded. The first
change a person saves makes the board theirs, and from then on Vela moves nothing
on it.

An automation is the second kind of caller. It holds no app session and cannot
declare requests in a manifest, so it authorizes differently while sharing the
same transactional write: a grant binds one workflow to one action, to the inputs
the user reviewed, to the target's manifest fingerprint and to its installation
identity. Editing the granted step, updating the app or reinstalling it ends the
grant, and authorization is rechecked inside the write transaction so a
revocation stops a call already in flight. Automation receipts and activity
entries use a caller id of `automation:{workflowId}`, which cannot collide with an
app id. See [the automations guide](AUTOMATIONS.md).

### App contributions to the top bar

The dashboard has a global top bar on wide layouts: the desktop you are on, then
search, then quick settings, notifications and the time. An app with the
`topbar` capability can add two things to it: **menus**, declared in the
manifest and shown at the left with the app's name while it has focus, and
**status items**, published while it runs and shown at the right. While a window
fills the screen its own bar takes the top bar's place, and both stand on that
one.

It is the widget bargain again, and for the same reason: the app supplies data
and the host draws it. No app code runs on the bar, nothing an app sends is
rendered as markup, no item carries a URL, and every icon and colour comes from
the host's own closed sets. The install review shows the capability as "Show
menus and small items in the top bar" and names the declared menus.

#### Declared menus

```json
"capabilities": { "optional": ["topbar"] },
"topbar": {
  "menus": [
    {
      "id": "file",
      "label": "File",
      "items": [
        { "id": "new", "label": "New sheet" },
        { "id": "close", "label": "Close window", "action": "close" }
      ]
    }
  ]
}
```

At most four menus per app; each `id` matches `^[a-z][a-z0-9-]{0,31}$` and is
unique within its scope; labels are 1–24 characters; each menu holds one to
eight items. Declaring `topbar` without the capability fails validation, as
does a duplicate id or an unknown field.

`action` is optional and comes from a closed set of two. `close` ends the
focused app's window; `return` leaves the app and goes back to the desk,
leaving the window open. Both are things the host already does with its own
controls, so a menu cannot reach anything an app could not reach over the
bridge. An item with no action is a label the host draws and does not act on —
it is rendered, because hiding it would make the menu lie about what the app
offers, and it is inert rather than a button that silently does nothing.

The set is deliberately two. A menu whose action were a free string would be a
name the host has to look up and interpret, which is the beginning of a
privileged plugin mechanism rather than a contribution contract. A richer
vocabulary is a later decision, and it will be a closed set too.

#### Published status items

`Vela.topbar.publish(items)` puts up to three small items at the right of the
bar. Each is a flat object; everything but `id` is optional:

```json
[{ "id": "temp", "icon": "thermometer", "label": "-4°C", "title": "Oslo, feels like -9", "tone": "caution" }]
```

`id` matches `^[a-z][a-z0-9-]{0,31}$` and is how publishing replaces an item
rather than adding one. `label` is text of at most 12 characters — what the bar
draws — and `title` is text of at most 200, the tooltip. The whole list is at
most 1024 bytes; over that is a 413, as it is for a widget summary. An item
needs at least an `icon` or a `label`, because an item with neither would be an
invisible thing occupying a slot.

`icon` names one of twenty marks the host already ships, and nothing else:
`battery`, `bell`, `calendar`, `check`, `clock`, `cloud`, `database`,
`download`, `envelope`, `globe`, `heart`, `lock`, `moon`, `music`, `pulse`,
`sun`, `thermometer`, `upload`, `warning`, `wifi`. A closed list rather than a
free string is the point: an app names an icon, it never supplies one, so the
bar can never be pointed at an image the app controls.

`tone` is `neutral` (the default), `positive`, `caution` or `critical`. An app
names a role and the host's tokens answer it; an app never names a colour. The
host puts the colour on the item's icon, or on a dot when it has none, and never
on its words, so the words have to say it as well.

Publishing replaces the previous list, so `[]` takes the items down. Clicking an
item raises the window of the app that published it, and does nothing else —
not a link, not an action. An item published from an app's full-screen page has
no window to raise, so clicking it does nothing at all.

An item is never anonymous. There is no room in a 44-pixel strip to write an
app's name beside a temperature, so the host puts it in the tooltip and in the
accessible name instead: `Weather: Oslo, feels like -9`. A person can always
find out what put something in their menu bar, which is the same rule desk
widgets follow.

| Operation | Authorization / behavior |
| --------- | ------------------------ |
| `topbar.publish` (bridge) | App session with the `topbar` grant; 403 without it, 422 for an unknown field, an unlisted icon or tone, a duplicate id or an over-length string, 413 over 1024 bytes |

**Where the items live, and how long.** Unlike widget summaries, they are not
stored on the server. They belong to one open window; the bridge that carries
them runs in the dashboard for exactly as long as that window does, and it
clears them on its way out, so an item can never name an app that is no longer
there. They do not survive a reload or a restart: republish from `Vela.ready`,
the same as widgets. An app session names the app and the installation, never
the view, which is the other reason these are not engine rows — there would be
no honest key to store them under.

**Versioning.** Both additions are new optional fields in manifest schema
`0.5.0`, adopted by the hub as snapshot `787a28d6c30fc9a5`. An older hub
refuses an unknown `view.window` or `topbar` block at validation with its
existing "additional properties are not allowed" message, and refuses `topbar`
in `capabilities.required` as an unsupported grant — so an app that wants to
run on both hosts should ask for it under `capabilities.optional` and check
`Vela.context.capabilities` before publishing. A hub that does not know
`topbar.publish` answers the request with "Operation is not granted" rather
than failing the app. `Vela.topbar.publish` needs SDK `0.5.0` or later; nothing
else in the SDK changed.

### App tabs in the window bar

An app with several screens usually draws a row of tabs of its own, which puts
two bars at the top of its window: Vela's, with the name and the controls, and
the app's. It can hand that row over instead. The app sends the names, Vela draws
them in the window's bar beside the app's name, and the app is told which one was
pressed.

```js
let current = 'today';

async function publishTabs() {
  let shown = false;
  try {
    ({ shown } = await Vela.tabs.publish(
      [
        { id: 'today', label: 'Today', icon: 'sun-horizon' },
        { id: 'week', label: 'Week', icon: 'kanban' },
      ],
      {
        active: current,
        status: 'Saved',
        action: { id: 'add', label: 'New task', icon: 'plus' },
        onSelect: (id) => { current = id; showScreen(id); publishTabs(); },
        onAction: () => openEditor(),
      },
    ));
  } catch { /* A host without this keeps the app's own tabs. */ }
  document.querySelector('.my-tabs').hidden = shown;
}
```

**Nothing has to be granted.** The bar belongs to the window the app is already
in. It is the widget bargain again: the app supplies data and the host draws it,
so nothing here is rendered as markup, carries a URL or names a colour.

**Keep your own tabs until `shown` is true.** A host with no bar for them answers
`shown: false`, and an older one refuses the call, as does the SDK in an app that
was opened outside Vela. An app that hides its own row first is an app nobody can
get around in.

| Field | What it is |
| --- | --- |
| `tabs` | Up to eight `{ id, label, icon? }`. `id` matches `^[a-z][a-z0-9-]{0,31}$` and is unique; `label` is at most 32 characters |
| `active` | The id of the tab showing. It has to be one of `tabs`; leave it out when none is |
| `status` | A few words beside the tabs, at most 40 characters: "Saved", "Updated 3:01 PM" |
| `action` | One button, `{ id, label, icon?, disabled? }` |

The whole message is at most 2048 bytes. Publishing replaces what was there, so
the app publishes again whenever any of it changes, and `tabs: []` clears the
row. In a narrow window the icons go first, then the app's name and the status,
and a row that still does not fit scrolls, with the active tab in view. So never
put something in `status` that is said nowhere else. Without an icon the action
shows its label; with one, the label is its tooltip and its accessible name.

Pressing a tab does not change the bar by itself: the app shows that screen and
publishes the new `active`, so the bar never claims a screen the app did not
open. The app is told with `vela:tab` or `vela:tab-action`, each with the `id`;
the SDK turns those into `onSelect` and `onAction`. After a press with a pointer
the host gives the keyboard back to the app; from the keyboard the focus stays in
the bar, so the next tab is one key away.

`icon` names a mark the host ships, by its [Phosphor](https://phosphoricons.com)
name: `archive`, `arrows-clockwise`, `article`, `backpack`, `basket`, `bell`,
`book-open`, `book-open-text`, `bookmark-simple`, `books`, `broom`,
`calendar-dots`, `cards-three`, `chalkboard`, `chart-bar`, `chart-line`,
`chart-line-up`, `chat-circle`, `check-circle`, `clock`,
`clock-counter-clockwise`, `code`, `columns`, `envelope-simple`, `file-text`,
`files`, `folder`, `gauge`, `gear-six`, `grid-nine`, `hard-drives`, `heart`,
`hourglass-medium`, `house`, `images`, `info`, `kanban`, `keyboard`, `lightbulb`,
`link-simple`, `list`, `list-bullets`, `list-checks`, `magnifying-glass`,
`map-pin`, `music-notes`, `package`, `paint-brush`, `plug`, `plus`,
`potted-plant`, `pulse`, `receipt`, `repeat`, `scan`, `scribble`, `signpost`,
`sliders-horizontal`, `spade`, `squares-four`, `star`, `suitcase-rolling`, `sun`,
`sun-horizon`, `tag`, `timer`, `tray`, `user`, `users` and `wallet`. Six short
names work as well: `bulb`, `chart`, `refresh`, `search`, `settings` and
`sliders`. An app and a dashboard are updated apart, so a name this host does not
have is left out rather than refused.

| Operation | Authorization / behavior |
| --------- | ------------------------ |
| `tabs.publish` (bridge) | Any app session. Answers `{ ok, shown }`; 422 for an unknown field, a repeated or malformed id, an `active` that is not one of the tabs or an over-length string; 413 over 2048 bytes |

Like status items, tabs are not stored. They belong to one open view and go with
it, so publish them again from `Vela.ready`. An app's own page shows them in the
same bar; a seamless view has no bar, and the agent's browser shows none.

**Versioning.** `Vela.tabs` arrived with this hub's copy of the SDK, which every
app is served from `_vela/sdk.js`; check for it before calling, as above. A host
that knows `tabs.publish` lists it in [service discovery](#service-discovery-and-local-file-preview).

### App-served surface windows

A surface is a screen described as data — the `surface-v1` format in
[vela-contracts](https://github.com/jhd3197/vela-contracts) — served by an app
over its `http` connection and drawn by the hub with its own components. It is
the widget bargain at window size: the app supplies a JSON document, the host
draws it, and nothing app-supplied executes in the dashboard.

An app with the `surfaces` capability asks for a window with the
`surfaces.open` bridge operation:

```json
{ "source": "/api/v1/server-gui/srv-1", "title": "web-01" }
```

`source` is a connection-relative path under the app's declared `baseUrl`,
checked against the same rule every connection path is: one absolute path, no
query string, no dot segments, no encoded separators. The host fills in the
calling app's id itself — an app cannot open a window in another app's name —
and opens the view on the active desktop. Asking for the same `(appId,
source)` twice raises the window that is already open rather than opening a
second one. A surface view binds to the app's installation exactly like an app
view, so an uninstall or reinstall marks the window as needing reopening
rather than handing it to the new installation.

The capability does not require a `connection` in the manifest. The two
declarations stay independent; an app with `surfaces` but no http connection
fails cleanly where the connection is used — the bridge operation opens the
window, and the proxy routes below answer 409 that the app has no http
connection to read through.

The window fetches its content through three owner-authenticated routes. They
are the owner pulling read-only data, so no grant or approval is involved; the
connection's own path rules, timeouts and response caps apply exactly as they
do to the app's calls.

| Endpoint | Behavior |
| -------- | -------- |
| `GET /api/desktops/{id}/views/{viewId}/surface` | Fetch `{source}/surface`; validate the document whole (`surface: 1`, at most 1 MB, 1,000 nodes, eight nesting levels — over any of them is a 422, never a trimmed tree) and return it |
| `GET /api/desktops/{id}/views/{viewId}/surface/frame` | Fetch `{source}/frame` with `scale` (0.1–1.0, default 0.75), `quality` (10–95, default 70) and `format` (`jpeg`/`png`, default `jpeg`), clamped rather than refused; the answer is `{image_base64, format, width, height, captured_at}` |
| `GET /api/desktops/{id}/views/{viewId}/surface/capabilities` | Fetch `{source}/capabilities` |

All three answer 404 when the view is not a surface view on that desktop, and
a clear error — never a 500 — when the app is uninstalled or has no http
connection. Surface views are never agent targets: `agentViewable` is false,
they cannot open in the managed browser, and no agent session can be issued
for one.

The window has two ways to look at one surface, switchable between auto,
screen and desktop. Desktop mode polls the document — `refresh.every` is a
floor, never polled faster — and renders it with the design system's pieces.
Screen mode polls a frame once a second and shows how old the picture is once
that matters. Auto picks from the capabilities answer. Buttons and actions the
document declares are inert in this milestone: the viewer is read-only.

### Automation contract

Automations are hub-authenticated; an app session cannot reach any of their
endpoints. Vela owns saved workflows, their revisions, permissions, schedules,
runs and events in `automations.sqlite`.

- The document format is Tramo's `WorkflowDoc` (`version: 1`). Vela validates it
  on save, import, activation and dispatch against one catalog of vetted step
  types, and refuses anything else. A newer document version is refused rather
  than downgraded.
- A draft may be incomplete. Activating or running additionally requires exactly
  one trigger at the root, every step reachable from it, every required setting
  filled in, and every app action allowed.
- Activation freezes the current revision. A run pins the revision, catalog
  version and runtime it executed against; editing the draft afterwards never
  changes a queued, running or waiting run.
- Execution happens in a private Node worker on a versioned, bounded stdio
  protocol. It receives the approved revision and nothing else — no hub token, no
  app session, no data directory, no listening port — and asks Vela to perform
  every side effect. It exits on its own if Vela stops talking to it.
- Step types that evaluate configuration as code, or reach the network directly,
  are excluded from the executor registry. Both the server and the worker refuse
  an unknown step type instead of skipping it.
- Vela is the only scheduler. One due moment is claimed once; occurrences that
  pass while Vela is not running are skipped and reported, never replayed as a
  burst. Webhook ingress authenticates with a per-workflow secret, is limited to
  a 64 KiB JSON body, refuses an identical replay, and changes nothing about
  Vela's bind, TLS or origin policy.

| Endpoint                                                                                | Authorization / behavior                                                                     |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `GET/POST /api/automations`                                                             | Hub; list with live state and statistics, or create                                          |
| `GET /api/automations/catalog`                                                          | Hub; vetted step definitions plus installed app actions                                      |
| `GET /api/automations/status`                                                           | Hub; runtime availability and the notification destination                                   |
| `GET/PUT/PATCH/DELETE /api/automations/{id}`                                            | Hub; `PUT` takes the expected revision and returns 409 on conflict                           |
| `POST /api/automations/{id}/activate                                                    | pause                                                                                        | archive | restore | duplicate` | Hub; activation requires an executable revision and current grants |
| `GET /api/automations/{id}/export`, `POST /api/automations/import`                      | Hub; steps only — never permissions, schedules or secrets                                    |
| `PUT /api/automations/{id}/grants`                                                      | Hub; `{app, action, allow, requestContract, targetContract}`, rejecting a changed review     |
| `POST /api/automations/{id}/runs`                                                       | Hub; returns a run id immediately                                                            |
| `POST /api/automations/{id}/webhook`                                                    | Hub; issues a new address and secret, shown once                                             |
| `GET /api/automations/runs`, `/runs/{runId}`, `/runs/{runId}/events`                    | Hub; durable history and ordered events                                                      |
| `POST /api/automations/runs/{runId}/cancel`                                             | Hub; stops future steps, never claims to undo finished ones                                  |
| `GET /api/automations/approvals`, `POST /api/automations/runs/{runId}/approvals/{gate}` | Hub; durable pending state and authenticated decisions                                       |
| `POST /api/automations/hooks/{tokenId}`                                                 | Per-workflow secret in `X-Vela-Automation-Secret`; starts that one workflow and nothing else |

### Release contract

See [the app guide](APPS.md#install-and-update) for installation and rollback.
New static app releases can be installed from a folder, uploaded ZIP or pinned
catalog without rebuilding Vela. Updates and rollback are explicit reviewed
actions; rollback restores the matching data checkpoint with a new revision.
Only retained legacy packages can be restored as v1. New release imports require
v2 and do not execute native processes or migration scripts. Existing trusted
bundled process apps keep their lifecycle workflow.

`data.migrations` is an optional array of `{from, to, file}` declarations. A
schema-changing update needs exactly one direct migration from the stored schema
to its target. Files contain bounded object-key `add`, `replace`, `remove` patches;
the engine validates resulting data with the candidate's schema before activation.
General executable migrations and multi-step graph resolution are unsupported.

There is no default catalog in a standalone hub. Health source is in the sibling
`vela-health/health`, with stable ID `health`. Set `VELA_CATALOG` to select
the catalog path/HTTPS URL. HTTPS indexes require `VELA_CATALOG_SHA256` as the
operator's trust pin. App author/publisher labels alone do not prove identity.

| Endpoint                             | Hub-only operation                                                 |
| ------------------------------------ | ------------------------------------------------------------------ |
| `GET /api/catalog`                   | Source, cached/error status and pinned releases                    |
| `POST /api/catalog/refresh`          | Keep last good index on failure                                    |
| `POST /api/releases/prepare`         | `{folder}` or `{app_id}`; optional `{app_id, rollback: releaseId}` |
| `POST /api/releases/upload`          | Raw ZIP body, at most 32 MiB; returns staged review                |
| `POST /api/releases/{review}/commit` | Exact reviewed `{capabilities, operations}` approval               |
| `DELETE /api/releases/{review}`      | Cancel and remove staged files                                     |
| `GET /api/apps/{id}/releases`        | Release history and retained previous versions                     |

Reviews last 20 minutes and pin staged bytes, installed bytes and data revision.
Only increasing app versions are accepted as updates; earlier versions require
rollback. New installation identities, app data, migration markers and release
records share one SQLite transaction. A journal coordinates installed-directory
swaps with that transaction. Startup recovers an uncommitted swap before serving
requests. App tokens are revoked on release changes. Pending reviews expire
and do not survive a restart. Releases/checkpoints are retained until explicitly
managed by the operator; no automatic release-history pruning is implemented.

### Engine API details

`GET /api/engine` â€” the "Local Engine" status powering the System UI:

```json
{
  "status": "running",
  "engine": "local",
  "endpoint": "http://127.0.0.1:7700",
  "apps_installed": 2,
  "apps_running": 1,
  "storage_bytes": 1234567,
  "data_dir": "/Users/juan/.vela"
}
```

`storage_bytes` = total size of the data dir (installed apps + logs + state).
`endpoint` is the local engine address as configured â€” currently hardcoded to
`http://127.0.0.1:7700`.

### Updates API details

Hub session only.

- `GET /api/updates` — what Vela currently believes, with no request made:
  `{ current, latest, available, notes, asset, checksum, capability, checkedAt,
  error, check, mode, hour }`.
- `POST /api/updates/check` — asks now, bypassing the six-hour cache. With the
  preference off it makes **no request** and answers `{ skipped: "off" }`.

The request is a single anonymous `GET` to
`https://api.github.com/repos/jhd3197/vela/releases/latest` with
`Accept: application/vnd.github+json`, no authentication and no body. Nothing
identifying the server is sent. `VELA_UPDATE_API` overrides the address, which
is how the tests and the distribution checks drive it without touching GitHub.
The answer is cached in `<data_dir>/updates/latest.json` for six hours; a check
that fails keeps the last good answer rather than blanking it, because being
offline is not evidence that there is no update.

`capability` says what this copy could do about an update: `installer` (a
Windows Inno Setup install, detected by the uninstall registry key or
`unins000.exe` beside the exe), `portable` (an unzipped Windows folder),
`tarball` (macOS/Linux), `source` (a checkout) or `container`. `asset` is the
matching release file for this capability and architecture, and `checksum` its
`.sha256` sidecar; both are `null` for `source` and `container`.

Preferences live under the `updates` settings key as
`{ check, mode, hour }`, validated on `PATCH /api/settings`. `check` defaults
to true and `mode` to `notify` — installing automatically is opt-in. The
scheduler checks two minutes after startup and then daily, publishing one
`kind: 'update'` notification per new release. `GET /api/doctor` carries the
same answer under `update` so the desk reads it with the health checks rather
than making a second request.

### Applying an update

- `GET /api/updates/job` — `{ state, percent, message, version, rollback }`.
  `state` is one of `idle`, `downloading`, `verifying`, `backing-up`,
  `applying`, `restarting`, `done`, `error`. `rollback` says whether there is a
  previous version to go back to.
- `POST /api/updates/apply` — requires `X-Vela-Confirm: update`; `428`
  without it. Refused with `409` when there is nothing newer, when one is
  already running, or when this copy cannot install for itself.
- `POST /api/updates/rollback` — requires `X-Vela-Confirm: rollback`.
- `GET /api/updates/report` — what the previous update did, once:
  `{ outcome: 'updated' | 'failed' | 'error', from, to, message }`, or `{}`.

The order is the guarantee. Download, verify against the `.sha256` sidecar
(whose filename must name this asset), back up, *then* replace. A failure at
any step before the replace leaves the computer exactly as it was, and a
checksum mismatch happens before the backup, not after it.

Replacing is a detached script, because a process cannot overwrite the files it
is running from. It waits for Vela's pid to exit, does the work, then starts
Vela again with the arguments it had. On Windows an installer copy runs the new
setup exe with `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS`
and a log; a portable copy and a macOS/Linux tarball move the install directory
to `<name>.previous` and move the staged one into its place, putting the old
one back if that fails. `.previous` is what a rollback moves back; an installer
rollback re-runs the previous release's setup, kept in `<data_dir>/updates/`
for seven days.

`<data_dir>/updates/update.log` is the journal. It is the only way the *next*
process can know what the one before it was doing, so it is written at every
step and read once on startup. Data is never part of an update: the data
directory is not read, written or replaced by any of it.

Automatic mode (`updates.mode = "auto"`) applies at `updates.hour` only when no
app is running, no automation is in progress and the last health run had no
failure. Otherwise it waits for the next day and the notice stays.

### Backups API details

Hub session only.

- `GET /api/backups` — `{ backups: [{ name, size, created_at, safety }] }`,
  newest first. `safety` marks a copy taken automatically before a restore.
- `POST /api/backups` (`201`) — creates one. Two in the same second get a
  `-2`, `-3` … suffix rather than failing.
- `POST /api/backups/{name}/verify` — the restore drill, in an isolated temp
  directory. Live files are never touched.
- `GET /api/backups/stats` —
  `{ count, totalSize, lastSuccessAt, lastName, keep, schedule }`, where
  `schedule` is `{ enabled, time, keep, timezone, nextRunAt, error? }`.
- `POST /api/backups/{name}/restore` — requires `X-Vela-Confirm: restore`;
  without it the answer is `428` and nothing changes. Returns
  `{ name, restored, skipped, safety, stopped, restarted, failedToRestart, restored_at, agentDesktopsStopped, agentTasksInterrupted }`.
  After confirmation Vela stops agent desktops and interrupts their tasks.
  A failed drill returns `409` without replacing live files.

The schedule is stored under the `backups` settings key as
`{ schedule: { enabled, time, keep } }` and validated on `PATCH /api/settings`
(`422` for a bad time or an out-of-range `keep`). It runs daily at `time` in the
server's own timezone, using the same arithmetic as automation schedules, so a
clock change behaves identically for both. There is no catch-up: a run missed
while Vela was not running does not happen later.

After verification Vela stops running *process* apps and creates a
`pre-restore-<timestamp>` safety copy. It restores files from the verified
temporary copy even if retention has removed the selected backup. It then
tries to restart the stopped apps. Check `failedToRestart` for app IDs and
`skipped` for imported themes this version cannot read.

Only files present in the backup are replaced. These can include `state.json`,
`settings.json`, `app-data.sqlite`, `desktops.sqlite`, `managed.sqlite`,
imported themes and installed `app.json` manifests. Managed app databases
and attachments, Files, uploaded wallpaper images and logs are separate.
Retention keeps up to three safety copies in addition to `keep` ordinary
backups.

### Errors and support bundle API details

Hub session only. Nothing here leaves the computer.

- `GET /api/errors?source=&resolved=&search=&page=` —
  `{ errors: [...], total, page, pageSize }`, newest first. `source` is
  `server`, `dashboard` or `app`; `resolved` is `true`/`false`.
- `GET /api/errors/stats` — `{ unresolved, lastDay, total, bySource }`.
- `POST /api/errors/client` — the dashboard reporting its own failure:
  `{ message, type?, stack?, url? }`. Answers `202` with
  `{ recorded }`; over 20 reports a minute the report is accepted and dropped,
  so a render loop that throws cannot fill the database.
- `POST /api/errors/{id}/resolve` with `{ resolved }`, and
  `DELETE /api/errors/{id}` (`204`).
- `GET /api/support-bundle`, `POST /api/support-bundle` (`201`, returns
  `{ name, size, created_at }`), `GET /api/support-bundle/{name}` (the zip).

An error is `{ id, fingerprint, source, type, message, traceback, endpoint,
count, firstSeen, lastSeen, resolved }`. The fingerprint is
`sha256(source|type|message[:200]|endpoint)`: a repeat of an *unresolved*
failure raises its `count` instead of adding a row, while a repeat of a
resolved one starts a new row, because that is news. Retention is 500 rows or
30 days, whichever comes first.

Unhandled server exceptions are recorded by an exception handler that re-raises,
so the caller still gets the `500` it would have got. An ordinary refused request
(a `404`, a `422`) is not an error and is not recorded. App frames are not
hooked: an app's errors are the app's.

#### The shape of every error body

Every refusal the engine returns carries the same three fields, and optionally a
fourth:

```json
{
  "detail": "unknown app: notes",
  "code": "apps.unknown",
  "status": 404,
  "details": { }
}
```

- `detail` is the sentence to show a person. It is unchanged from every previous
  version of Vela, and it is the field a caller should read.
- `code` is `group.reason`: a stable, lowercase, dotted name for *which* refusal
  this is, for a caller that wants to branch on one without matching on English.
- `status` repeats the HTTP status, so a body that has been logged or forwarded
  still says what it was.
- `details` is present only when a refusal has structured context to add.

`code` and `status` are additive and were introduced together; a caller that
only reads `detail` and the HTTP status is unaffected, and that includes the SDK
and the dashboard. New codes may appear as new refusals are added, and an
existing code does not change meaning. A request rejected by request-body
validation before it reaches a handler still answers FastAPI's own `422` shape,
where `detail` is a list rather than a string.

A support bundle contains `README.txt`, `meta.json`, `settings.json`,
`doctor.json`, `apps.json`, `desk.json`, `errors.json`, `automations.json` and
`logs/<name>` (the last 500 lines of each). Settings values whose key matches
`token|secret|pass|key|credential|authorization` are replaced, and all free text
is scrubbed of `Bearer`/`Basic` tokens, bare JWTs and credential assignments.
App storage, chat history, wallpapers and the access password are never
collected. Bundles older than 7 days are pruned. See `SECURITY.md`.

### Health API details

Hub session only. Reading never starts a sweep, so opening a page costs
nothing; `POST /api/doctor/run` is the deliberate action.

- `GET /api/doctor` — the last sweep:
  `{ checks: [...], ranAt, summary }`. Before the first sweep in this process,
  `checks` is empty and `ranAt` is `null`.
- `POST /api/doctor/run` — runs every check and returns the same shape. Checks
  run together with a per-check timeout (5 s) inside one wall-clock budget
  (15 s); a check that raises or overruns becomes one `warn` rather than
  ending the sweep.
- `POST /api/doctor/{key}/repair` — `{ ok, detail, check }`, where `check` is
  that check re-run afterwards, so a caller updates one row without a second
  sweep. Recorded in `audit.log`. An unknown or unrepairable key is `422`.

A check is `{ key, title, status, detail, repairable, ranAt }` with `status`
one of `ok`, `warn`, `fail` or `skipped`. `skipped` means the check does not
apply to this server (no HTTPS, no catalog, no chat model) and is excluded
from the summary's counts. `repairable` is true only where a repair exists
*and* there is something to repair. Failing checks sort first.

The thirteen checks are `data-dir`, `port`, `certificate`, `stale-apps`,
`orphans`, `worker`, `node`, `psutil`, `catalog`, `ollama`, `backups`,
`settings` and `update`. `stale-apps`, `orphans` and `settings` have repairs;
`orphans` creates a backup before it removes anything, and removes nothing if
that backup fails. The scheduler sweeps about a minute after startup and then
daily, publishing one notification (`kind: 'health'`) per newly failing check
and re-arming only after that check passes again. Nothing leaves the computer:
every check reads local state.

### Logs API details

All four routes need the hub session and refuse anything that is not a plain
file name inside the data directory's `logs/`. "Show developer tools" decides
what the dashboard shows, never what a request may do, so it is not a
server-side check.

- `GET /api/logs` — `{ "logs": [{ name, kind, size, modified, base, rotated }] }`.
  `kind` is `server`, `audit`, `worker` or `app`; `base` is the log a rotated
  file belongs to (`server.log` for `server.log.1`).
- `GET /api/logs/{name}?lines=&from_end=&pattern=` —
  `{ name, lines: [...], total, truncated }`. Without `pattern` this tails
  (`from_end=true`, the default) or heads the file. With one it searches: a
  case-insensitive substring, or a regular expression when the pattern is
  wrapped in `/…/`. `total` counts every line or every match, so `truncated`
  says whether more exist than were returned. At most 5000 lines per request.
- `GET /api/logs/{name}/download` — the whole file as `text/plain`, as an
  attachment. It carries the hub token like any other call, so the dashboard
  fetches it rather than linking to it.
- `DELETE /api/logs/{name}` — truncates the file in place, so the running
  handler keeps writing to it, and records the action in `audit.log`. Requires
  `X-Vela-Confirm: clear`; without the header the answer is `428` and nothing
  is deleted. Rotated copies are not touched.

Vela writes `server.log` (2 MB × 5, shared by the console server and the tray),
`audit.log` (install, uninstall, launch, stop, update, backup, restore, repair
and log clearing, each with `actor=local` or `actor=remote`), and one
`<app-id>.log` per process app. `httpx` and `httpcore` log at `WARNING`, so a
request line no longer appears for every poll.

### Service discovery and local file preview

An embedded SDK app can use `await Vela.system.info()` after the handshake.
The result describes the current frame. A version 1 response lists
`storage.read`, `storage.write`, `widgets.publish`, `topbar.publish`,
`tabs.publish` and `surfaces.open` under `services`. Each entry has its own
version, `granted` for the session capability and `available` for view support.
`tabs.publish` needs no capability, so it is always granted.
An agent window has no top bar, no bar for tabs and no surface opener. A
full-screen dashboard app page supports the top bar and tabs, while a dashboard
app window also supports opening surfaces. Check both fields. Each operation still
checks the session, request and required approvals when it runs.

The SDK announces `system.info` in the protocol 1 ready message. An older
host omitting the descriptor yields version 0 with an empty service map.
When the SDK itself is older, check for the method before calling it.

`Vela.files.readText(file)` decodes one file selected in the app's own
browser file input. No selection returns null. A file larger than 100,000
bytes, invalid UTF-8 or a NUL byte causes rejection. The helper sends
nothing to the server. Preview as plain text and let the user decide
whether to persist it using the existing revisioned storage operation.

### Dashboard artwork

An installed SDK or managed app can name a PNG in its existing `icon`
manifest field. Vela accepts a single frame up to 512 pixels on each side
and 256 KiB, located inside the package. The summary's optional `iconUrl`
identifies the checked bytes. An update that changes the file changes this
URL. Built-in tile marks and category fallbacks remain available. The
unversioned icon route continues to serve existing package assets.

## Data Directory

Default: `~/.vela/` (overridable with env var `VELA_DATA_DIR`).

```
~/.vela/
  installed/          # one folder per installed app (copied from apps/)
  state.json          # { "<app-id>": { "pid": int, "port": int, "pid_ctime": int|null, "started_at": iso8601 } }
  settings.json       # hub settings (theme, chat model, ntfy config â€” see Settings)
  app-data.sqlite     # installation identities and app-scoped revisioned JSON
  logs/<app-id>.log   # stdout/stderr of running apps
  backups/<YYYYMMDD-HHMMSS>/   # hub backups (state, settings, installed manifests)
```

`pid_ctime` is a process creation-time token recorded at launch (Windows
`GetProcessTimes` FILETIME int; Linux `/proc/<pid>/stat` starttime; `null` on
macOS, where the platform provides no token). Liveness = PID alive AND ctime
match, so a reused PID can never impersonate the original process; where the
token is `null`, liveness degrades to a bare PID check.

## App Manifest (`app.json`)

Every app is a folder containing `app.json`:

```json
{
  "id": "hello-vela",
  "name": "Hello Vela",
  "version": "1.0.0",
  "description": "A tiny static page served locally.",
  "icon": "icon.svg",
  "color": "#8b5cf6",
  "category": "getting-started",
  "author": "Vela",
  "platforms": {
    "posix": { "run": "python3 -m http.server {port}", "port": 8801 },
    "windows": { "run": "python -m http.server {port}", "port": 8801 },
    "web": { "entry": "index.html" }
  }
}
```

Rules:

- `id`: lowercase slug, unique, matches the folder name.
- `color`: optional hex accent for the app's icon tile in the hub UI; surfaced as
  `"color"` in app summaries. Defaults to the hub blurple (`#9184d9`) when absent.
- `platforms` keys: `posix` (macOS/Linux), `windows`, `android` (may be `null` = unsupported), `web` (PWA â€” see below).
- `run`: shell command; `{port}` is substituted with the manifest `port` (or a free port if taken).
- `port`: preferred local port the app listens on. Optional â€” omit for apps that don't serve HTTP.
- The app process runs with its working directory set to its installed folder.
- **Runtime shape**: `runtimes` lists what the manifest can do on the current
  platform â€” `"web"` first when a `web` entry exists, plus `"process"` when
  there's a non-null entry for the current platform (a subset of
  `["web", "process"]`, web-first). `runtime` is the one the hub actually uses:
  `"web"` wins when both exist, else `"process"`, else `null` (unsupported).
  `hello-vela` ships both `web` and `posix`/`windows` entries, so it resolves to
  `runtimes: ["web", "process"]`, `runtime: "web"`. Both fields appear in app
  summaries and in launch/status responses.

## Web Apps / PWAs (the iPhone & Safari path)

iOS cannot install native apps from a browser. Vela's answer: **an app can also be a web app**.
A manifest with a `"web"` entry â€” `{ "entry": "index.html" }` â€” means the app folder is a
static web app the hub serves directly. This works on every platform, including iPhone via
Safari's "Add to Home Screen".

- **Support**: a `web` entry makes the app `supported: true` on EVERY current platform.
- **Serving**: installed web apps are served under `/apps/{id}/` â€” the entry file at
  `/apps/{id}/`, other files relative to it. Served from the installed copy in the data dir.
  404 (or redirect to install) if not installed.
- **Generated PWA pieces** (backend generates these on the fly from `app.json`, they are NOT
  files in the app folder):
  - `/apps/{id}/manifest.webmanifest` â€” `name`, `short_name`, `start_url: "."`, `scope: "."`,
    `display: "standalone"`, theme/background colors, icons (from the app icon).
  - `/apps/{id}/sw.js` â€” service worker so the app works offline after first
    load: navigations are network-first with the cached shell as offline
    fallback; cache-first applies only to same-origin static assets on an
    extension allowlist; API calls and non-GET requests are never cached. Its
    cache is versioned (`vela-{id}-{version}`) and on activate it deletes only
    caches with its own `vela-{id}-` prefix that aren't the current version â€”
    hub caches and other apps' caches are never touched.
  - `/apps/{id}/icon-192.png` and `/apps/{id}/icon-512.png` â€” PNG icons for the web manifest.
- **Lifecycle**: web apps spawn no process. `POST /launch` on a web app installs if needed and
  returns `{"id": ..., "running": true, "pid": null, "port": null, "url": "/apps/{id}/",
"runtime": "web", "runtimes": [...]}`. `POST /stop` is an explicit no-op returning
  `{"running": false}` â€” the web app stays installed and served. For web apps,
  `status.running` mirrors `installed`, `url` is `/apps/{id}/`, and the active runtime
  surfaces as `runtime: "web"`.
- **App icons for iOS**: a web app SHOULD ship a 180x180 PNG and reference it from its own HTML
  via `<link rel="apple-touch-icon">` so Add-to-Home-Screen gets a proper icon.
- **The hub itself is also a PWA**: the frontend ships its own `manifest.webmanifest` + service
  worker (`web/public/sw.js`) so users can Add the Vela hub to their home screen too. The hub
  SW deletes only stale caches prefixed `vela-shell-`/`vela-runtime-`/`vela-api-` outside its
  keep set â€” per-app caches (`vela-{id}-...`) belong to installed apps and are never touched.

## REST API

Base URL: `/api`. All responses JSON. Errors: `{"detail": "..."}` with proper HTTP status.
CORS: authenticated APIs do not allow cross-origin browser reads. See the
authentication section above. Supply `Authorization: Bearer <hub-token>` for
hub operations; app tokens work only on `/api/app/*`.

### Platforms

`GET /api/platforms`

```json
{
  "current": "posix",
  "supported": ["posix", "windows", "android"]
}
```

### Available apps (registry)

`GET /api/apps` â€” lists apps bundled in `apps/` merged with install/run state.

```json
{
  "apps": [
    {
      "id": "hello-vela",
      "name": "Hello Vela",
      "version": "1.0.0",
      "description": "...",
      "category": "getting-started",
      "author": "Vela",
      "installed": false,
      "running": false,
      "url": null,
      "supported": true,
      "runtimes": ["web", "process"],
      "runtime": "web"
    }
  ]
}
```

`supported` = the manifest has a non-null entry for the current platform OR has a `web` entry
(web apps are supported everywhere). App summaries for installed web apps carry
`"url": "/apps/{id}/"` and `running: true`. Summaries resolve installed-first: when an app is
installed, the installed copy's `app.json` (in `<data_dir>/installed/<id>/`) is the source of
truth, so the summary reports the INSTALLED version, and apps stay listed, launchable, and
servable even if their source folder under `apps/` is gone.

`GET /api/apps/{id}` â€” single app, same shape plus `"manifest": { ...full manifest... }`.
404 if unknown.

`GET /api/apps/{id}/icon` â€” serves the app's icon file (image/*). 404 if none.

### Lifecycle

Install, launch, stop, and uninstall are serialized by a backend-wide lifecycle lock â€” a
concurrent launch of the same app returns 409 rather than spawning orphan processes â€” and
`state.json` writes are locked per store.

`POST /api/apps/{id}/install` â€” copies the app from `apps/` into the data dir as a clean
replace: any previous installed copy is removed first, then copied fresh (never merged).
Idempotent.

```json
{ "id": "hello-vela", "installed": true }
```

`DELETE /api/apps/{id}` â€” uninstall: stops it if running, removes installed copy.

```json
{ "id": "hello-vela", "installed": false }
```

`POST /api/apps/{id}/launch` â€” installs if needed, starts the process locally. The run
command resolves from the INSTALLED copy's manifest, so launch works without the source
folder under `apps/`.

```json
{
  "id": "system-info",
  "running": true,
  "pid": 12345,
  "port": 8802,
  "url": "/apps/system-info/",
  "runtime": "process",
  "runtimes": ["process"]
}
```

`url` is null if the app has no port. 409 if already running. 400 if unsupported on the
current platform (including the android stub). After launch, apps with a port get a TCP
readiness probe (127.0.0.1:port, 0.1s interval, 5s max); on timeout the process is stopped,
its state cleared, and launch fails with 502 "did not become ready".

`POST /api/apps/{id}/stop`

```json
{ "id": "hello-vela", "running": false }
```

`GET /api/apps/{id}/status`

```json
{
  "id": "system-info",
  "installed": true,
  "running": true,
  "pid": 12345,
  "port": 8802,
  "url": "/apps/system-info/",
  "started_at": "2025-01-01T12:00:00",
  "logs": "last ~40 lines of the app log",
  "runtime": "process",
  "runtimes": ["process"]
}
```

`GET /api/health` â†’ `{"status": "ok", "version": "0.1.0"}`

### Settings

`GET /api/settings` â€” hub settings. The ntfy password is write-only: the API
reports `passConfigured` and never echoes the secret.

```json
{
  "theme": "dark",
  "chat_model": null,
  "chat_history": true,
  "ntfy_config": {
    "server": "",
    "topic": "",
    "user": "",
    "passConfigured": false,
    "events": { "digest": true, "status_alerts": true }
  }
}
```

`chat_model: null` = use the backend default model. `chat_history` toggles
server-side conversation history for the assistant.

`PATCH /api/settings` â€” partial update of the same keys (unknown keys ignored).
Semantics: absent key â†’ keep, `""` â†’ clear, value â†’ set. Nested objects
(`ntfy_config`, `ntfy_config.events`) merge. Returns `{"ok": true}`.

### Notifications (ntfy)

Push notifications via an [ntfy](https://ntfy.sh) server configured in Settings.
The backend POSTs JSON `{topic, title, message, tags, priority}` to
`{server}/{topic}` (basic auth when `user` is set) and validates the receipt
(`event === "message"`, matching topic, numeric time) before reporting success.
Distinct 502 errors for: not configured / invalid address, auth denied (401/403),
rate limited (429), server unreachable, invalid receipt.

`POST /api/notify/test` â€” optionally saves `{"ntfy_config": {...}}` from the
body first, then sends a test notification.

```json
{ "ok": true, "id": "abc123", "accepted_at": "2025-01-01T12:00:00" }
```

`POST /api/notify/publish` â€” `{title, message, tags?, priority?}` (priority 1â€“5,
default 3). Same response shape as test.

`GET /api/notifications` â€” in-memory ring buffer of the last 50 notifications
sent by this backend (newest first):

```json
{
  "notifications": [
    { "timestamp": "...", "title": "Vela hub digest", "kind": "digest" }
  ]
}
```

`kind` is one of `publish`, `test`, `digest`, `status_alert`.

A background scheduler ticks every 15 minutes while the app runs:

- **digest** (if enabled): once per day after 09:00 local â€” running apps,
  installed count, data-dir disk usage.
- **status_alerts** (if enabled): notifies when a previously-running app
  process is found dead (web apps excluded â€” they spawn no process).

### Assistant (Ollama)

Local AI assistant backed by Ollama (`OLLAMA_URL` env var, default
`http://localhost:11434`), scoped to hub data via tools: `list_apps`,
`app_status(app_id)` (pid/port/uptime for process apps), `app_logs(app_id, tail?)`,
`engine_status`. Bounded: max 5 model rounds and 8 tool calls per turn, 256KB
response cap, 24KB per tool result. Rate limit: 12 requests/minute per client.

Conversations are stored in `chat.sqlite` beside the other hub data when
`chat_history` is true, and the model context is rebuilt from that transcript
(last 16 messages) on every turn, so a server restart does not silently start an
unrelated model conversation behind a visible history. The stored transcript and
the model context are deliberately separate: the transcript keeps up to 400
messages per conversation and 200 conversations, pruned oldest-first, with 64KB
per message. A stopped or failed turn stores the partial answer it produced,
marked interrupted.

Access scope: Vela is a single-user personal server, so every request carrying
the hub bearer owns every conversation; there is no per-user partition. An
unknown id is 404, never another conversation. When `chat_history` is false no
durable record is written, a `conversationId` identifies only that request, and
turning the setting off deletes every stored conversation immediately.

`GET /api/ai/status` â€” never errors, even with Ollama down:

```json
{
  "reachable": false,
  "url": "http://localhost:11434",
  "chat_model": "qwen3:8b",
  "models": [],
  "hint": "..."
}
```

When reachable: `{"reachable": true, ..., "model_available": true, "models": [...]}`.

`POST /api/chat` â€” body `{"messages": [{"role": "user", "content": "..."}],
"conversationId": null}`; messages must end with a user message (400 otherwise).
Responds with `text/event-stream`, one JSON object per `data:` frame:

| event           | shape                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------- |
| conversation id | `{"conversationId": "<uuid>"}` (first frame)                                                |
| streaming text  | `{"text": "<answer so far>"}`                                                               |
| tool activity   | `{"activity": {"id": 1, "tool": "list_apps", "state": "running" \| "complete" \| "error"}}` |
| final answer    | `{"done": true, "text": "<full answer>"}`                                                   |
| failure         | `{"error": "<message>"}`                                                                    |

Keepalive comment lines (`: keepalive`) are sent every 15s; the model request is
aborted when the client disconnects. With Ollama down, the stream still opens
and delivers a graceful `error` frame. The first frame also carries `title` when
the stored conversation was titled from this question. A `conversationId` that
does not exist is refused with an `error` frame rather than being replaced by a
new one.

### Conversation history

All of these require the hub bearer and return 409 when `chat_history` is false.

| Endpoint                                              | Behavior                                                                                                                                                                                      |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/chat/conversations?query=&archived=&limit=` | `{"conversations": [...], "enabled": true}`; newest first, bounded, searching titles and message bodies. Returns `{"conversations": [], "enabled": false}` instead of 409 when history is off |
| `POST /api/chat/conversations`                        | 201 with a new empty conversation                                                                                                                                                             |
| `GET /api/chat/conversations/{id}`                    | Conversation with its `draft` and full `messages`                                                                                                                                             |
| `PATCH /api/chat/conversations/{id}`                  | `{title?, archived?, draft?}`; a draft change does not reorder history                                                                                                                        |
| `DELETE /api/chat/conversations/{id}`                 | 204, permanent. Archiving is a separate reversible operation                                                                                                                                  |
| `POST /api/chat/conversations/import`                 | One-time import of a browser-held transcript; a server-side marker makes repeats no-ops, so a second tab or a retry cannot duplicate it                                                       |

A conversation summary is `{id, title, createdAt, updatedAt, archived,
messageCount, preview}`. Titles are derived from the first question and can be
renamed; later questions never rewrite a chosen title.

### Backups

Backups live under `data_dir/backups/<YYYYMMDD-HHMMSS>/`. Verification checks
SQLite integrity, stored JSON and manifests. Vela retains ten ordinary backups
by default. See [Backups API details](#backups-api-details) for coverage,
safety copies and the live restore operation.

`GET /api/backups` â†’ `{"backups": [{"name": "20250101-120000", "size": 12345, "created_at": "..."}]}` (newest first).

`POST /api/backups` â†’ 201 `{"name": "...", "created_at": "...", "size": 12345}`.

`POST /api/backups/{name}/verify` â€” restore drill: the backup is copied into an
isolated temp dir and validated there (every JSON file parses; every installed
manifest loads); live files are never touched.

```json
{
  "name": "20250101-120000",
  "ok": true,
  "verified_at": "...",
  "files": [{ "file": "settings.json", "ok": true }],
  "manifests": [{ "id": "hello-vela", "ok": true }]
}
```

404 for unknown or malformed names.

## Static Hosting

If `web/dist/` exists, the backend serves it at `/` (SPA fallback to `index.html`
for non-`/api` routes). If not, `/` returns a small JSON notice pointing at the API.

## Backend Layout

The tree, what mounts what and where a refusal is rendered are described in
[DEVELOPMENT.md](DEVELOPMENT.md#backend-layout). In outline: `vela/api.py` is
the app factory and defines no route; `vela/router_registry.py` is the ordered
mount table; `vela/routers/` holds one module per group of routes, alongside the
two routers that predate it (`vela/automations/api.py`, `vela/desktops/api.py`)
and `vela/webapps.py`, which serves installed apps.

`docs/API_SURFACE.md` is the committed inventory of every `METHOD /path` the
engine serves, generated from the served OpenAPI spec. A route added, removed or
renamed is a diff in that file in the same commit.

Route precedence: `/api/*` and `/apps/*` are matched BEFORE the SPA fallback —
the frontend's SPA fallback must never swallow `/apps/{id}/...` requests. Note
that the hub shell's OWN routes (`/apps`, `/library`, `/environments`,
`/settings`, `/app/:id`) must not collide with backend app serving at
`/apps/{id}/` (plural, with an id) — the backend only claims `/apps/{id}/...`
for KNOWN app ids; `/apps` (bare) belongs to the SPA. The embedded app route is
`/app/{id}` (singular) to avoid any ambiguity.

## Frontend Expectations — the Hub Shell

The dashboard is a full shell, not a single grid page: one frame around a
**stage**. The frame is a rail and a top bar drawn as one surface, the desktop's
own wallpaper out of focus, and the stage is what you are looking at, with rounded
corners: the desk, a page, or a window that fills it. It speaks the Nocturne visual language (Inter, pale lavender
surfaces, purple-leaning accents, solid app tiles in each manifest's `color`),
in light and dark.

Surfaces that overlap take their stacking from one named scale
(`web/src/styles/_layers.scss`) rather than a number chosen where it is used:
workspace, attached panel, overlay, top bar, rail, flyout, switcher, menu.

- **Top bar** (44px): the left is the desktop you are on, with a menu that
  switches, adds, renames and deletes desktops and shows them all; its name is
  written only when there is more than one. The declared menus of the app in
  focus stand beside it, with that app's name. Search is in the middle: a small
  field that opens out into the ⌘K palette. The right holds the status items running apps have
  published, quick settings, the notification bell and the clock. Focus has one
  answer: on the desk it is the selected window, and on `/app/{id}` it is that
  app. While a window is maximized its own bar takes this bar's place, and the
  right side lies over that one with search folded to an icon, so there is one
  bar at any time. At phone widths the bar holds the Vela mark, search and the
  bell; an app on screen replaces it with its own.
- **Rail** (64px, or along the bottom at phone widths): the Vela mark, then one
  list, then **All apps**, and at the foot Settings, light or dark, and who you
  are — plus, for a remote session, Sign out. The list is the apps the user
  **pinned** (core tools and installed apps alike, in the saved order) followed
  by whatever else has a window on this desktop, in the order it was opened. The
  default pins are **Ask** and the **Marketplace**. An app whose process runs
  without a window is on the **Running** tab of All apps and not here. The mark
  goes to the desk; on the desk it puts every window away and, pressed again,
  brings the same ones back. An icon opens its app, brings its window forward, or
  minimizes the window that is already in front. A bar at the icon's edge says
  that it is open: long for the one in front, which also has `aria-current` and a
  raised surface, and short for one behind it or put away. An app carries an
  amber dot only when one of its own published widget summaries says `attention`.
  Pins are stored on the server as `rail.pinned` (core ids or app ids; the
  dashboard drops any that no longer resolve). They can be dragged into another
  order, and an app dragged from All apps is pinned where it is dropped.
  Right-click, Shift+F10 or long-press an icon to open it, move it, or pin or
  unpin it; the same pin actions are in All apps and the app menu. Every icon is
  named on hover and keyboard focus, with the state of its window, and the list
  scrolls so the foot controls stay reachable in a short window.
- **Settings**: on wide layouts a desk window — a `host` view with surface
  `settings`, one per desktop — with the section list beside the section, like
  a desktop OS settings app. Asking for a section (`/settings#section`, search,
  the bell, the desk's Personalise) opens that window or brings it forward at
  that section. Host views are owner chrome: they are never agent targets, and
  the surface list is closed (`library`, `ask`, `settings`). At phone widths
  Settings is a full-screen view over the page instead.
- **All apps** (`/apps`): every app in a panel over whatever was on screen, the
  one place that answers "which apps do I have". A search field at the top
  filters the grid live; Enter opens the first match; `Ctrl+Space` (`Cmd+Space`
  on a Mac) toggles it from anywhere, and Escape or a press beside the panel puts
  it away. Four tabs cut the same set: **All** (installed apps by name, then
  Vela's own tools, then a tile leading to the Marketplace), **Frequent** (the
  twelve opened most, once enough has been opened), **Running** and **Updates**.
  Each tile is a large icon with a label, the app's own `badge` when it has one,
  and an amber dot when a summary says `attention`. Right-click, Shift+F10 or a
  long press opens a context menu — Open, Open full screen, Pin to rail, Add
  widget to desk (when the app declares widgets), App settings, Stop (running
  process apps) and Remove — and arrow keys move between tiles in the
  `role="grid"`. Open counts live in `<data_dir>/usage.json` behind
  `GET /api/usage` and `POST /api/usage/{id}`: one count per app per day, thirty
  days kept, written only when someone deliberately opens something, removed with
  the app, and never sent anywhere. On a phone it is a four-column grid that
  fills the stage.
- **Phone**: there is no hamburger. The rail lies along the bottom of every page
  — beside its content, never over it — with up to six apps, **All apps** and
  Settings, so an app opens with one tap; the mark, search and the bell are at
  the top. A window is the whole stage, and minimizing it there changes only what
  that phone shows, never the windows on the computer. A page's own panel slides
  in from the left edge: Ask puts its conversation list there. A swipe up from
  the desk's bottom edge opens All apps; a swipe down from its top closes it;
  press-and-hold raises the same context menus a right-click gives.
- **Shortcuts**: `web/src/shell/keys.js` is the one list of key combinations;
  the listeners, the shortcut sheet and the hints beside menu items all read
  it. The shell's listener owns `Ctrl+K`/`⌘K` search, `Ctrl+Space`/`⌘Space`
  to toggle All apps, `Ctrl+1`..`Ctrl+9` for the pinned apps in rail
  order, `Alt+Shift+←/→` to step between desktops, `Esc`, and `?` or `Ctrl+/`
  for the sheet. The window host owns the window keys, which act on the
  selected window: `` Alt+` `` switcher (Alt held; release chooses), `Alt+↑/↓`
  maximize and restore-or-minimize, `Alt+←/→` halves, `Alt+Z` the layout
  picker, `Alt+Shift+W` close and `Alt+Shift+D` show desktop (a toggle kept by
  `useDesktopViews`, which remembers what it put away per desktop).
  `Alt+Shift+↑` opens the desktop overview and `Alt+Shift+L` locks through the
  existing app lock when one is enrolled. Letters match `event.code`, so Option on a Mac
  works. Modifier chords fire even in a field; plain keys and the Alt
  shortcuts yield to editable targets. None of them reach an app's iframe.
- **Workspace**: an optional context panel, a contextual header and the content
  surface. The header holds a page's title and its actions, and is not drawn when
  a page has neither; search and the bell are the top bar's at every width. A
  healthy server is not reported: the header shows a “Can’t connect to Vela”
  notice with Retry only when the engine resource has actually failed, and the
  server address badge only while developer tools are on. Missing or
  still-loading data is neither.
  Pages that show their own `<h1>` do not repeat it in the header; Ask uses it.
- **Windows** (hub and compact chrome): a window has one bar, in the app's own
  colour, deep on the window in front and pale on the ones behind it, with a thin
  mat of the same colour around the app. The bar holds the app's icon and name,
  [the tabs it published](#app-tabs-in-the-window-bar), and minimize, maximize
  and close. Every hue is brought to the same lightness, so the text on the bar
  reads whatever `color` a manifest names (`web/src/appTint.js`).
- **An app's own page** (`/app/{id}`, hub and compact chrome) has the same bar in
  the same colour. In place of minimize and maximize it has a `⋯` menu (Pin/Unpin,
  Add widget to desk, App settings, Reload app, Open in new tab, Stop app, Close),
  and its close control leads back to where the app was opened from (else the
  desk). A state is written in the bar only while it is something other than
  running. While the frame connects, the app is
  shown centred over a dimmed ground; after a 10-second timeout that becomes
  "This app did not respond" with Reload and Stop. A missing app shows "App
  unavailable" with a Marketplace link. `view.appearance: "dark"` draws this bar
  in the dark tokens under any hub theme. Seamless apps keep their floating Vela
  menu instead, extended with Pin and Add widget.
- **Desk** (`/`): the home of Vela is a widget board over the user's wallpaper,
  with the rail beside it. It replaces the earlier launcher-only Home, and with
  it the rule that `/` shows no system information: a desk may show what the
  server actually knows. Widgets are rendered by the host and never invent
  data — a widget type ships only once a real source for it exists, so weather,
  Health, Money, Meals, Photos and Paperless are absent rather than mocked.
  A board nobody has arranged is not stored: the server lays it out each time it
  is read, from **Today** (the date, the weather when it is on, a line for what
  each app has on today, and what needs you), a card for up to three apps that
  have published something, and **Your apps** (every app, each tile an Open
  control). See [what the desk shows by itself](#what-the-desk-shows-by-itself).
  With nothing published yet that is the date and the apps. There are two boards:
  six columns above 860px and two below, edited and stored separately, never
  reflowed into each other. Each widget is a labelled region. While a window is
  open the board steps back behind it.
- **Arranging the desk**: **Add widget** opens a grouped, searchable list of
  every placeable type — Vela's own first, then one group per app that provides
  any. **Arrange desk** turns on dragging and resizing, undo and redo
  (Ctrl+Z / Ctrl+Shift+Z), a per-widget menu with Duplicate, Remove and any
  options that type has, and keyboard arrangement on a focused frame: arrows
  move, Shift+arrows resize, Delete removes, each announced through an
  `aria-live` region. **Done** saves, **Cancel** restores, and navigating away
  with unsaved changes prompts. A long press enters Arrange mode on a phone.
  Boards persist behind `GET/PUT /api/desk`, which is the first desktop under its
  original name. Each board that is read says whether somebody `arranged` it; a
  `PUT` holds both, and `widgets: null` leaves one for Vela to lay out, which is
  what **Reset desk** sends. A `PUT` built on an older `revision` answers 409 with
  the current one and the dashboard reloads and says so, and an invalid board
  answers 422 without storing anything. A board may only name a widget type that
  exists now, so uninstalling an app removes its widgets rather than leaving dead
  frames.
- **Files** (`/files`, a core app): browses the folders named in
  `settings.files.shares` (`id`, `label`, `path`, `writable`), managed in
  Settings › Files and defaulting to one `Downloads` share under
  `<data_dir>/shares/downloads`. **A path is served only when it resolves
  inside a configured share.** Every route names a share id and a path relative
  to it, and there is deliberately no route that accepts a whole path; `..`, an
  absolute path, a drive letter, a UNC path and a symlink pointing out of the
  share are all refused by the same check, and a refusal never names the real
  path. Vela's own data directory cannot be configured as a share.
  `GET /api/files` lists the shares, each marked `reachable`;
  `GET /api/files/{share}?path=` lists a folder (name, path, kind, size,
  modified, folders first), capped at 5000 entries with `truncated` when there
  are more; `GET /api/files/{share}/download?path=` sends a file, as an
  attachment unless `inline` is asked for and the kind is one a browser renders
  — an SVG is never inline, because it is an image that can carry script;
  `POST …/folder`, `…/rename`, `…/move` and `DELETE /api/files/{share}?path=`
  change things, and `POST …/upload?path=&name=` streams one file of at most
  2 GB. A read-only share refuses every change. Deletes move to
  `<data_dir>/trash`, listed by `GET /api/files-trash` and cleared after 30
  days. Every change is written to `audit.log` as a `files` event. The engine
  authenticates by header, so the dashboard fetches a file with the session and
  hands the browser a blob rather than linking at `/api/…` directly, and a text
  preview is shown as text rather than rendered.
- **Identity** (`settings.identity`: `serverName`, `displayName`, `initial`):
  two labels the user chose. `serverName` is what the desk and All apps call
  this computer, not the address it answers on — naming it changes nothing
  about how the server listens. `initial` is derived from the display name (or
  the server name) on read and is never accepted from a caller, so no two
  surfaces can show a different letter for the same person; a patch offering
  one is refused, as is an unknown field, a non-string, or a name over 60
  characters. Both are asked once on first run, both may be left blank, and
  both are edited in Settings › General. The rail's foot draws a 34px avatar
  with the initial, labelled "<displayName> · <serverName>", opening Settings ›
  General; with no name there is no avatar rather than a placeholder letter.
  Ask greets by display name when there is one.
- **Needs you and Later**: what is waiting for a person is one list
  (`web/src/desk/useNeedsYou.js`) — the apps whose summaries say `attention`, one
  row each, and whatever the engine is waiting on. The Today card shows the first
  and how many more there are; the bell and the **Needs you** widget show all of
  it. Each app's row has **Open** and **Later**, and in the widget the summary's
  `actions` that the user has already granted — they open the app, as the app's
  own widget does; Vela does not run an app's action on its behalf. Later calls
  `POST /api/widgets/{app}/{widget}/snooze` and puts that one widget aside for
  eight hours in `<data_dir>/snooze.json`; `DELETE` on the same path brings it
  back. A snoozed entry is still returned in full by `GET /api/widgets` and is
  still drawn by the app's own widget — the summary is untouched and the app is
  told nothing — but it carries `snoozedUntil`, and the list, the rail's dot and
  the one in All apps leave it out until then. An expired snooze is deleted the
  next time the file is read, and uninstalling an app forgets its snoozes.
- **Status strip** (`.desk-statusbar`, wide layouts only, in the desk's bottom
  corner, hidden while arranging): how much of the volume Vela's data sits on is
  used, when the last backup was made, and the connection mode in words. It draws
  only the parts it actually has and does not render at all when it has none. On
  a phone the top of All apps carries the server's name, the running count and
  today's traffic instead.
- **Connection mode** (`network.mode` in `GET /api/system/metrics`): `https`
  when the server was started with a certificate or the Wi-Fi listener is up,
  `lan` when it is bound wider than loopback or reached through a configured
  public origin, otherwise `local`. It is read from how the server was actually
  started, never from a setting, so it cannot claim to be private while
  listening to the network.
- **Network today** (`network.today`): `bytesSent`, `bytesRecv` and `total`
  since local midnight, sampled from `psutil.net_io_counters()` every 10 s and
  written to `<data_dir>/metrics/net-<date>.json` at most once a minute, 30 days
  kept. Counters that go backwards (a reboot, an interface reset) are skipped
  rather than guessed at.
- **Weather** (`settings.desk.weather`: `enabled`, `latitude`, `longitude`,
  `label`): the only outbound request the desk makes, off until the user names a
  place in Settings › Appearance. `POST /api/weather/locate` geocodes a typed
  name once through Open-Meteo and stores the coordinates, not the name; `GET
  /api/weather` returns the current temperature and the WMO code in words,
  cached for 15 minutes, and returns `{"enabled": false}` without making any
  request while the switch is off. Coordinates are rounded to two decimal places
  before they leave the computer, and nothing else is sent — no key, no account,
  no identifier. The Today card and the clock widget show the reading when there
  is one.
- **Dragging an app onto the desk**: an app tile in the desk's **Your apps**
  widget or in All apps is draggable and carries `application/x-vela-app`.
  Dropping it on bare
  board adds that app's first declared widget at the cell it landed on, pushing
  neighbours down if it does not fit, and opens Arrange so it can be moved at
  once. An app that declares no widget, or one already on the board, says so
  instead of placing something unrelated.
- **Personalise** (Settings › Appearance; the desk menu's Personalise, and a
  long press on bare wallpaper on a phone, open it there): the wallpaper — the
  eight painted images `choroni` (the default), `paramo`, `medanos`, `chiguire`,
  `pueblo`, `avila`, `castillo` and `canaima`, the `sage` and `night` gradients,
  `daily` (a standing choice that resolves to one of the painted set by the
  local day of the year and moves on at midnight), or `custom` — plus **Darken at
  night** (`dim`), which shows the picture in the dark theme as it would look
  after sunset, and **Show app names** (`labels`). `GET/PUT/DELETE /api/wallpaper`
  stores one image in the data directory: JPEG, PNG or WebP only, checked against
  its own header rather than its declared type, at most 8 MB, replaced rather
  than accumulated, and removing it returns the desk to `choroni`. The drawn
  picture rides on `data-desk-wallpaper` and the standing choice on
  `data-desk-choice`, which differ only under `daily`; `data-desk-tone` carries a
  per-image `light`/`dark` hint, so a picture that is dark already is darkened
  less. All of them are on the body on every page, because the rail and the top
  bar are drawn over the picture too; `data-desk` is there only while the desk is
  on the stage.
- **Desk widgets and their sources**: `today` (the browser's clock, `/api/weather`
  and `/api/widgets`), `needs-you` (`/api/widgets` and the engine's own
  activity), `clock` (the browser's clock and `/api/weather`), `apps` and
  `running` (`/api/apps`), `ask` (`/api/chat/conversations`),
  `system` and `volume` (`GET /api/system/metrics`), `flows`
  (`/api/automations/status` — `runsToday`, `failuresToday`,
  `averageDurationMs`, counted since this computer's midnight) and `backups`
  (`/api/backups`, with **Back up now**). `/api/system/metrics` reports CPU,
  memory, uptime and a 60-sample CPU history taken every 10 s in memory only,
  plus one entry per volume the user named in `settings.desk.volumes` and the
  one Vela's own data sits on. It answers `{"available": false}` when psutil is
  missing rather than failing, and a volume that is not connected is reported
  as unreachable rather than dropped. `settings.desk` holds
  `volumes`, `wallpaper`, `dim` and `labels`; a volume path must be a folder
  that exists or `PATCH /api/settings` answers 422. Settings › Desk is where
  volumes are added and removed.
- **Marketplace** (`/library`; labelled Marketplace in the UI, the URL keeps
  the `library` name): one place to find, install, update and remove apps,
  replacing the separate Manage apps page. Three tabs ride in `?tab=`:
  **Discover** (default) shows the apps you do not have yet as catalog cards —
  icon tile, name, category and version, the app's own description, and an
  Install action — led by a small featured row of described apps, with search
  and category chips; installed apps are not repeated here. **Installed** lists
  everything on this computer (packages and connected web apps) as rows leading
  to the detail drawer, with an All / Running filter, Open, updates and removal.
  **Updates** gathers the apps with a newer pinned release and offers **Update
  all**, which installs each in turn and reports any that fail. The single "Add
  an app" dialog stays in the header and offers only supported sources: "Install
  from file", "Connect a website", and — only while developer tools are on — a
  folder on the server computer. Manifest URLs and pasted JSON are not supported
  sources. `/apps/manage` is not a route (the backend owns the `/apps/*`
  namespace); links to the management surface point at `/library?tab=installed`.
- **Ask** (`/ask`, `/ask/{conversationId}`): a conversation panel with date
  groups, search, archived view and per-conversation rename/archive/delete; a
  contextual header with the conversation title, model and connection state; the
  transcript; and the composer. Below 1100px the panel overlays the workspace.
- **Embedded app view** (`/app/{id}`): versioned hub/compact/seamless
  presentation over an iframe of `/apps/{id}/`. `hub` and `compact` render
  inside the shell, beside the rail, with the contextual header naming the app
  and no second app bar; `seamless` keeps its own standalone chrome with the
  host's Vela menu. Each offers **App settings**.
  If the app is installed but a process app that is stopped, show an
  interstitial with one Open button instead of the iframe; nothing else — not
  polling, a prefetch, a render effect or a passive visit — may start a process.
  A removed or unknown id recovers inside the shell.
- **System** (`/environments`): a developer destination. With developer tools
  off the route stays valid and explains itself, offering an explicit "Enable
  developer tools" action and a way back; visiting never enables it. With them
  on it has tabs, the active one in `?tab=`: **Overview** (the default) shows
  the Local Engine card from `GET /api/engine` — status dot and Running pill,
  endpoint, applications installed, storage used, data directory — plus the
  running apps; **Logs** (`?tab=logs`, the open file in `?log=`) lists the
  files Vela wrote, grouped by what wrote them with rotated copies under their
  base, and shows one of them with a line count, search, auto-refresh,
  Download and a confirmed Clear. Automation runs are linked to their own
  viewer rather than duplicated here.
- **Settings**: a popup over the current screen with searchable categories for
  General, Appearance, Chat & privacy, Local AI, Notifications, Backups &
  storage, and Developer tools while that preference is on. Theme previews and
  chat preferences save through the settings API; notification connection
  details have an explicit Save action. Switching categories keeps unsaved form
  entries. Existing `/settings#category` links open the matching category over
  the desk, with `#storage` → Backups & storage and `#network`/`#environments` →
  Developer tools. General includes phone setup, Home Screen installation and
  the developer-tools switch. Backups can be created and verified through the API.
- **Developer tools**: one browser-local preference (`vela-developer-tools`),
  off when absent and off for any unrecognized value, never inferred from the
  host, user agent or installed apps. It is reactive and shared: switching it
  updates navigation, search, settings, app menus and app details immediately,
  without reloading, remounting an open app, discarding a draft, changing a
  grant or touching app lifecycle. Unavailable storage falls back to memory for
  the session and says so; another tab on the same origin is followed.
- **App detail** (drawer, from any card): description, author, access and trust,
  release history, the Add-to-Home-Screen section for web apps, the app's
  permissions, and — under developer tools — a collapsed Diagnostics block.
- **App settings** (drawer, from an app's own workspace): permissions,
  connection setup, earlier-data import, update and removal, plus Diagnostics
  under developer tools.
- **App diagnostics**: one collapsed block per app holding identifiers, runtime,
  process and start time, platform commands and ports, the log tail, manual
  start/stop and the action execution history. It fetches nothing until opened.
- **Permissions**: action requests are decisions, not diagnostics. They stay
  available with developer tools off, a waiting decision is announced above the
  app with a Review control, and the drawer names the requesting app, the
  action, the app it happens in, and what Allow does and does not grant.
- Poll `GET /api/apps` every 5s globally; `status` for the focused app; `engine`
  every 10s. All consumers share those requests; pages do not add their own.
- All fetches relative `/api/...`; Vite proxy forwards `/api` and `/apps`.
- The hub remains an installable PWA (v1 work: manifest, sw.js, icons) â€” keep it.
