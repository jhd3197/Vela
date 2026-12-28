# Testing Vela

Use disposable installations and data directories. The hub's automated checks
use temporary fixtures; do not point them at your personal Vela data.

## Core checks

After [developer setup](DEVELOPMENT.md), run from the repository root:

```bash
npm --prefix web run check
```

The same command runs in CI: lint, formatting verification, the ratchet guards,
Node tests, Python tests, then the dashboard build. It stops at the first
failure. Use `npm --prefix web run format` to fix formatting, or run individual
checks while iterating: `npm --prefix web run lint`, `node --test
tests/bridge.test.mjs tests/resource.test.mjs`, `python
scripts/run-python-tests.py`, and `npm --prefix web run build`. Browser
acceptance remains a separate step.

The Python suite runs through `scripts/run-python-tests.py`: the same tests as
`python -m unittest discover -s tests`, spread over worker processes. Serially
it takes over twenty minutes, mostly waiting for managed-app services to stop;
in parallel it takes a few. It uses half the CPUs (at most 12) by default; set
`--workers N` or `VELA_TEST_WORKERS` to change that, and pass file patterns to
run part of it, for example `python scripts/run-python-tests.py
"test_managed*.py"`. It remembers how long each test took in `.local/` and starts
the slowest first. `unittest discover` still works and runs the same suite
serially.

### Managed web apps

`tests/test_managed_contract.py`, `test_managed_lifecycle.py`,
`test_managed_gateway.py` and `test_managed_recovery.py` run against a real
disposable HTTP service, `tests/fixtures/managed-web/service.py`, started as a
child process the way a hosted application is. It keeps notes in SQLite with a
write-ahead log and attachments as files, signs in with both a bearer token and
a cookie, reports exactly which credentials reached it, serves ranged downloads,
redirects and event streams, and can be told to start slowly, fail its
migration, bind without becoming ready or exit without warning.

`tests/fixtures/managed-web/fixture_build.py` builds a package for the machine
running the test: a launcher this computer can execute, zipped and pinned by
digest exactly as a real release is. It bakes in the running interpreter, which
is why it is a fixture and not a template.

These suites start processes and take a few minutes. Two things they cannot
prove, and neither should be reported from them:

- **That a browser accepts the gateway's session cookie.** It carries `Secure`
  on an `http://*.localhost` origin, which browsers allow because that origin is
  trustworthy and `httpx` refuses because the plain rule says so. The suite
  moves the cookie into the jar by hand; `web/scripts/test-managed-apps.mjs` is
  the evidence.
- **That another device resolves an app's name.** `*.apps.vela.invalid` needs a
  DNS entry on the network. A phone viewport proves layout, not resolution or
  certificate trust.

`node web/scripts/test-managed-apps.mjs` covers the first of those in Chrome,
against `scripts/serve-managed-fixtures.py`. It is where the browser-only
questions are settled, and each one has already been a real finding:

- Chrome resolves `<app>.apps.localhost` itself, with no hosts file and no DNS
  server, and treats that origin as trustworthy over plain HTTP.
- The `__Host-` session cookie is set, is host-only, and is invisible to page
  script; a page on a sibling app's hostname can read none of the app's cookies
  and cannot toss one onto the shared parent name.
- A launch ticket is spent by going to it and by nothing else. A `fetch` from a
  page on a sibling hostname used to spend one, which is what this check found.
- An app stays signed in inside the window when its own cookie allows it, and a
  `SameSite=Lax` cookie does not reach a framed app -- which is why the window
  is a compatibility question for each application rather than a given.

### Background work

Wait for the behavior a test needs with `threading.Event` or `asyncio.Event`
and a bounded timeout. A short sleep followed by a tick-count assertion also
measures runner scheduling and logging speed, which can fail a healthy loop
on a busy machine. `tests/test_loops.py` waits for ticks before checking error
recovery, duplicate starts and shutdown. Its error-recovery cases deliberately
take longer than the old 60 ms window and still require one log per failure.
Stop workers in cleanup, and join them before closing a log capture so the
last error is included. Keep elapsed-time assertions for actual timing
contracts, such as interrupting a long interval during shutdown.

### Ratchet guards

`node web/scripts/ratchet.mjs` runs the structural guards in
`web/scripts/ratchets/` against `web/scripts/ratchets/baseline.json`, which
records how many findings each file is allowed. A file that is not in the
baseline is allowed none, so the first violation in a clean file fails with the
file and the line named. A count that fell fails too, asking for the baseline to
be lowered — that is what keeps a cleanup from quietly growing back.

```bash
node web/scripts/ratchet.mjs            # check, as the aggregate check runs it
node web/scripts/ratchet.mjs --report   # every finding, including line escapes
node web/scripts/ratchet.mjs --update   # rewrite the baseline after a cleanup
node web/scripts/ratchet.mjs --only browser-boundary
```

Two of the guards belong to the design system. `tokens` refuses a colour written
anywhere but the generated token sheet, a hand edit to that sheet, and a raw
pixel `padding`, `gap` or `margin` between 3px and 28px in a partial that has
declared itself migrated. `themes` regenerates every bundled theme from its
recipe and measures its contrast, so a theme that drifts or stops being readable
fails here rather than on somebody's screen. Both sit at zero: the design system
has no baselined findings, only counted line escapes for art.

```bash
node web/scripts/build-tokens.mjs   # after changing web/src/design/
node web/scripts/build-themes.mjs   # after changing a theme recipe
```

`build-themes.mjs` writes nothing while any bundled theme fails the gate.

A line that must stay as it is carries `// ratchet: allow <guard id> <reason>`;
the escape is counted and `--report` lists it. `--update` refuses to raise a
count unless `--allow-growth <guard id>` says so on the same command line, which
leaves the decision in the Git history. Writing a guard is in
[DEVELOPMENT.md](DEVELOPMENT.md).

`web/scripts/compare-screenshots.mjs` is what a visual change is checked
against: capture before, make the change, capture after, compare. It starts its
own disposable engine and never touches an installed server.

```bash
node web/scripts/compare-screenshots.mjs capture .local/shots/before 17750
node web/scripts/compare-screenshots.mjs capture .local/shots/after 17750
node web/scripts/compare-screenshots.mjs compare .local/shots/before .local/shots/after .local/shots/diff
```

Capture both sides on the same port, because the dashboard prints the address it
is served on; the clock is frozen at capture time for the same reason. The
comparison reports how far the changed pixels moved as well as how many moved,
and both matter: a large soft gradient re-dithers between builds, which counts a
quarter of the desk as changed while a max delta of 2 says nothing looks
different. Then open the diff image. A percentage alone has never closed a
change. The tool applies the base by attribute, so it measures the stock theme;
a non-stock theme needs the base set through the API.

`web/scripts/test-shared-ui.mjs` carries the design system's browser evidence: a
gallery of every primitive in every tone and both bases, asserting each mark
resolves to the colour its tone names; every contrast pair of every bundled
theme measured as the browser computes it, not as the maths predicts it; reduced
motion stopping everything on the page; and the segmented control showing its
focus ring and moving on the arrow keys.

`web/scripts/fixtures/theme-*.json` are the import cases, one per outcome — a
value carrying `url(`, one trying to close its own declaration, a font Vela
would have to fetch, a schema version from the future, a slug that is not one,
and the name of a theme that ships.

`web/scripts/test-desktops.mjs` covers the dashboard side against a real engine
on its own port: the migrated desk as Desktop 1, a second workspace with its own
board and wallpaper, the selection staying on the device that made it, a direct
`/desktops/<id>` link and one that names nothing, the menu from the keyboard
with focus returning, a rename that lost its race, deleting a desktop leaving
the apps installed, and All apps drawing over the desk without unmounting it.
It also drives the shell from the keyboard: typing on a tile goes to search,
menu type-ahead, stepping between desktops, maximize and restore by key, the
window switcher, show desktop, close, and the grouped shortcut sheet; and it
checks that the tab title follows the focused window and that a click inside an
app brings its window forward. A window is framed in its app's colour, and it
keeps what was typed in it while it is away: put away from its own bar or by
pressing its icon on the rail, and brought back by pressing that again. Snap
layouts are opened by key, from the window
menu and by resting on maximize; a quarter and two thirds land where they
should; a title-bar drag to the top maximizes; Show desktop and Bring windows
back work from the desk menu; the overview counts windows; and quick settings
switches light and dark. `test-rail.mjs` also drags a pin to a new place, and
`test-security.mjs` locks with Alt+Shift+L and from quick settings.

`test_agent_conversion.py` is the one that means something: a listening Vela on
a disposable data directory, an installed app, a window open on the desk, and a
managed browser that ends up showing that app through the restricted host page —
proved by capturing a frame of it. It also checks that a desktop allowing
nothing is refused rather than converted, that a window which cannot come along
says so, and that turning the agent off gives the workspace back and takes the
grants with it.

`test_browser_runtime.py` runs the real worker process: it starts and reports
its protocol and browser, gives each desktop its own browser and each browser
its own views, refuses a command for a desktop it does not hold and one nobody
implemented, enforces the policy it was handed rather than a mocked one, hands a
frame over as a file instead of on the control channel, and — killed while Vela
is waiting on a command — fails that command in bounded time and leaves nothing
running. Without the browser installed it skips with a reason.

`agent-tools.test.mjs` covers observation and input against a real page: a
nested cross-document frame contributing addressable controls, a modal appearing
in the next observation, replace and append typing, an allowed key reaching the
page and a disallowed one never doing so, and a coordinate click landing where
the observation said it would. The point of it is the refusals — a control
renamed between the look and the click, a control that has been removed, an
observation spent by the action it authorised, a reference from another view, an
action naming no observation, and a wait that ends whether or not its condition
arrived. Without the browser installed the browser half skips with a reason; the
bounds on keys, text, coordinates, scrolls and waits are checked directly and
always run.

`test_agent_tools.py` runs the same tools through a listening Vela, a managed
browser and the Notes fixture: opening the app, waiting for its own text,
reading its real controls out of the sandboxed frame, typing into it and seeing
the next observation change. It checks that a personal desktop has no tools,
that a tool nobody declared is not a tool, that an app or site the desktop does
not allow is refused before a window exists, that a view on another desktop is
not addressable, and that looking at an unchanging view five times in a row
stops with `no_progress`. The two that matter most: the agent clicking the app's
own New button changes nothing when no grant covers the save, and a named action
runs only with a grant bound to that exact request — replaying the same request
key returns the first answer instead of writing twice. Its pure-Python half —
the no-progress rule and the bounded evidence record — needs no browser.

`web/scripts/test-agent-window.mjs` covers the Agent window against a real
engine: opening it from the desktop menu on a personal desktop shows the setup,
which asks the four questions — model, apps, websites, changes — and contains none
of the words a person should never have to read (worker, protocol, port, the
browser library's name). Asking before changes is the default, the other choice
says in so many words that it is not a trust-everything switch, and a desktop
that allows nothing cannot be started. It then checks that what the screen says
about the runtime and the models is what the engine says, that a personal
desktop refuses a task, that approvals need owner authentication, and that the
window minimizes to the rail and comes back. It asserts on structure and on
refusals rather than on a model being installed, so it is honest on a machine
with no model server.

`test_viewer.py` covers watching and taking over. The lease half needs nothing
and always runs: the second request losing, eight simultaneous requests through
a barrier producing exactly one writer, two desktops having their own, a lease
that nobody used timing out, using one keeping it alive, and an observer always
being able to see who is typing. It also covers a click outside the view, a
click that is not a point, a view with no known size, and input decided from a
picture more than ten seconds old. The end-to-end half needs the browser and
skips with a reason without one: a frame that is of one view and never carries a
path, bytes served `no-store` behind owner authentication, a picture nobody
captured not being served, watching changing nothing, taking over being
exclusive and bumping the generation, input without the lease reaching nothing,
a key a person may not press still being refused, and — the reason the epoch
changes at all — an observation the agent was holding no longer working after a
takeover.

`test_agent_runs.py` covers the supervisor with a scripted model and a
recording tool surface, so it is about the loop rather than about Chromium: a
task running to a result with nobody watching, ordered events readable from a
cursor, one task at a time per desktop, a queued task cancelled without ever
starting, a running one stopped mid-dispatch, each budget ending the run with a
sentence naming it, a tool refusal reaching the model rather than being
swallowed, an unknown tool name never reaching anything, a model without tool
support refused before a window opens, and an approval pausing the run and then
dispatching the *same* call once it is answered. Its API half exercises the
routes against the real store: submission deduplicated by request id, a personal
desktop taking no tasks, a task belonging to its desktop, deleting a desktop
taking its tasks, and turning history off removing what was kept.

Say plainly what that suite does not establish. The model is a fixture, so it
proves the machinery and nothing about whether a real model can decide what to
do. That has its own script — see
[evaluating a model](DEVELOPMENT.md#evaluating-a-model) — which runs a real model
against a real browser and reports per attempt. Recorded results belong in a
progress note with the model, the machine and the failure types as they were.

`agent-web.test.mjs` covers websites, files and sessions in a real browser,
against a disposable fixture site. The half that needs no browser checks the
describing: field names come out of a form body and values never do, a body in a
shape nothing understands is described as nothing rather than guessed at, and
only an unsafe method is asked about. The browser half is where the claims are:
a submission to a read-only site never reaching the fixture at all, a submission
under review being described by its shape while its values stay out of what Vela
is told, an allowed one being sent once and reporting its status, a redirect off
the approved site being refused like any other hop, a download landing under a
generated name inside the directory Vela owns — from a site suggesting
`../../report.csv` — an oversized one refused with nothing left staged, a file
reaching a page only through a path Vela chose, a dialog dismissed and recorded
instead of blocking the page, two desktops not being signed in as each other,
and a kept sign-in being what the next browser starts with until it is erased.

One of its tests records a limitation rather than a guarantee. When a connection
dies before any response byte arrives, Chromium retransmits the request below
route interception: Vela is asked once and the site can receive it twice. The
test asserts that measured behaviour, that Vela records the outcome as unknown,
and that a second attempt through the page or the agent is refused.

The fixture site runs on loopback, which the network policy refuses. The worker
policy takes `allowPrivateSites`, which lets an origin that is *already approved*
be on this machine and changes nothing else — the rest of loopback and the whole
local network stay refused, and the suite asserts that. A server passes it only
when `VELA_BROWSER_ALLOW_PRIVATE_SITES` is set in its environment, which is for
running site fixtures and nothing else.

`test_site_policy.py` is the decision on its own, with no browser: a site rule
stored before effect modes existed reading as read-only, an effect mode nobody
defined being refused rather than guessed, a file upload described as one instead
of as an empty form, and an approval's binding changing when the method, the
address, a field name, the body or whether Vela could read the body changes.

`test_artifacts.py` covers the files. Its store half checks that a name from a
website becomes a label and never a location, that an executable extension is not
one a file is stored under, that an oversized upload is refused while it is being
written and leaves nothing behind, that a download is only accepted from the
directory Vela handed the worker, that an expired artifact is gone rather than
old, and that an id from one desktop is worth nothing on another. Its API half
checks that the bytes come back as a download behind owner authentication with
`no-store` and `nosniff`, and that deleting a desktop takes its staged files and
leaves the installed apps exactly as they were.

`test_agent_concurrency.py` covers several desktops at once and what happens
when one goes wrong. No browser: the model and the tools are fixtures, and what
is under test is the supervisor's decisions. Two tasks on one desktop running in
the order they were given; two desktops not waiting for each other; a task held
by the concurrency limit saying so and staying honestly `queued` rather than
showing `starting`; cancelling one while it waits ending it rather than spending
the slot it eventually gets. Then the queue rule: a failure holding the queue
with a reason, the owner's *carry on* being what starts the next one, submitting
something new also clearing the hold, and one desktop's hold not touching
another's. It also checks that a task which did not succeed records the last
step there is a receipt for, that a retry is a new run leaving the original
exactly as it ended, that a desktop with an unaccounted-for submission refuses
to repeat it until somebody says they checked, that selecting a window on one
desktop leaves the other alone, and that a third managed browser is refused with
a sentence and nothing sent.

Its authority half uses the real hub: removing an app drops every grant held
against it, a question about an app that is gone can no longer be answered, and
another app's grants are left exactly as they were.

`test_agent_conversion.py` also turns a desktop's agent on and off five times in
a row and checks that nothing survives a cycle — no browser context, no grant,
no session. A leak there is not one anybody sees once; it is one per cycle.

`desktop-snap.test.mjs`, `desktop-drag.test.mjs` and `genie-motion.test.mjs`
cover the window interactions as arithmetic, with no browser. The snap suite is
about what a drag near an edge *means*: where an offer starts, that moving a
window to the other pane leaves the side it came from empty rather than showing
it twice, that a closed or minimized member leaves its slot behind, that a
minimized one goes back into that slot only while it is free, and that a split
too narrow to draw as two is drawn as one without the stored arrangement
changing. The drag suite is about what a dropped app card carries — identity
only, checked by asserting that a token, some markup and some app state put on
the same object do not appear anywhere in the payload.

`genie-motion.test.mjs` is the approved motion, on a controlled clock. The
preset is asserted by the values the geometry uses rather than by its label,
because the prototype carried swoop 10 in three separate places and a test that
read only one of them would have passed while the motion was wrong. Then: neck
10 being a lead of 0.10; bands nearer the icon leading bands further from it;
the furthest band starting exactly at the lead; collapse and expansion being
different curves rather than one played backwards; a shape converting back to a
time so a reversal resumes mid-warp; a reversal lasting as long as the distance
left; 140 bands that overlap with no gap at 0, 25, 50, 75 and 100 per cent; the
swoop peaking in the middle, vanishing at both ends and pointing opposite ways
in the two directions. Its lifecycle half covers generations — a completion from
a cancelled run changing nothing — and cancelling settling to the state that was
*decided* rather than the shape on screen, which is what stops a hidden tab
leaving a half-collapsed window nobody can click.

What those cannot establish is how it looks. Real-frame inspection at several
densities, both themes and a physical phone is browser and device work; record
what was actually looked at rather than inferring it from a passing suite.

`test_agent_retention.py` covers what is kept and what leaves the computer. The
rules themselves need nothing: a picture of a window outliving nothing else, and
task history being the only class a backup carries. The backup scope is asserted
against `BACKED_UP_FILES` directly, because that list is an allowlist and the
exclusion of a kept sign-in and a staged file is a property of the list rather
than of a filter somebody has to maintain. Then, against a real hub: the
retention policy being readable, an expired file actually disappearing, turning
history off removing the tasks *and* their events, and a support bundle
containing the health numbers while containing none of a seeded task
instruction, approved site, filename or file contents. It also quiesces the run
service the way a restore does and checks that every grant, browser lifetime and
unresolved submission is gone and that what was running is reported as
interrupted — never resumed.

The three Doctor checks are asserted to answer something a person can act on
rather than a stack trace, and the agent-files repair is asserted to be
runnable.

`test_approvals.py` covers changes that wait for a person. Its first half is
the sentence somebody decides from: a secret-looking field described and never
repeated, a long value clipped, a change too large to list saying how much
changed rather than listing part of it, and a first write describing the fields
it sets rather than "nothing becomes 2 fields". Its second half is the flow, and
is mostly about the answer *not* counting — the wrong digest, the second click,
the click after the window closed, after the policy changed, after the run
stopped, after the app gave up, and after the request expired. Each of those
checks the stored data as well as the status code. It also covers one question
for a repeated identical change, a different question for a different one, an
app seeing only its own, an app session unable to resolve anything, a person's
own change never becoming a question at all, and extensions that cannot push
past the absolute deadline.

`bridge.test.mjs` covers the host side of that: a write answered 202 keeps the
app's request open past the ten-second reply timeout, the app is told
`vela:pending` rather than that it failed, and when the owner approves the
effect happens exactly once. It also covers the compatibility path — an app
whose SDK announced no features is answered immediately with a message saying it
cannot wait, and its question is withdrawn rather than left on the owner's
screen.

`test_agent_permissions.py` covers what an agent may change: an unclassified
operation being unavailable, an agent session that cannot reach the dashboard or
an unclassified app route, reading needing only that the desktop allows the app,
every change needing a grant however it arrives, a grant that covers one exact
request not covering a different one, restoring needing its own grant rather
than riding on write, an action needing both the app's declared permission and
the agent's, a policy change taking every grant and session with it, a grant not
surviving the app being reinstalled, and — run a dozen times — a revocation
racing a live write with one answer: a refusal that changed nothing or a success
that happened.

`test_desktop_views.py` covers open views and layouts: a view bound to the
installation it opened against and not inherited by a reinstall, opening the
same app twice bringing one window forward, a second window when one is asked
for, the same app open in two desktops as two views, owner surfaces refusing
anything outside their closed list, bounded window geometry, a view remembering
a route and not a page dump, a layout saved against its revision, a closed split
member leaving an explicit empty pane, and closing a view leaving the app
installed with its data intact. `tests/desktop-window-state.test.mjs` checks the
geometry without a browser, `tests/rail-items.test.mjs` which icons the rail has
and in what order, and `tests/desk-summaries.test.mjs` what the desk makes of the
summaries apps publish: when one is too old to show, what is asking for somebody,
the lines on the Today card and how many of them fit.

`test_desktops.py` and `test_desktop_migrations.py` cover the desktop service:
creating, renaming and deleting a workspace, per-concern revisions, that
`/api/desk` and the scoped board route agree about one board and one revision,
that each desktop keeps its own picture and two desktops sharing a photo store
it once, that deleting a desktop leaves installed app data alone, and that the
desk migration is lossless, idempotent and produces exactly one Desktop 1 even
when interrupted between copying the wallpaper and committing the row.

The Python suite covers manifests, authentication, scoped storage, migrations,
connections, app actions, releases, launcher behavior, automations, the log
store, the health checks, the error record, the support bundle, backups
with their schedule and restore, and the update check with its
apply path — downloads, checksum refusal, the journal, rollback decisions,
automatic-mode gating and the generated apply scripts. Nothing in the suite
contacts GitHub or replaces anything on the machine running it. Node checks
cover the host bridge, service-worker boundaries, shared request behavior
(polling, overlapping refreshes, errors, and cleanup) and the automation worker's
protocol. No sibling checkout is needed.

The automation checks cover document validation and the excluded step types,
revision conflicts, imports that must stay drafts without permissions, permission
grants and their invalidation by an app update, idempotent retries, durable runs
and their history across a restart, cancellation, interrupted outcomes, schedule
arithmetic through both clock changes, one-claim-per-occurrence dispatch, webhook
authentication and replay, and approvals resumed against the revision they
started on. The ones that execute a workflow need the automation runtime; without
it they skip with a reason rather than failing. Install it with
`python scripts/setup-automation-worker.py`. The worker's own checks run the real
process over its real protocol, including its watchdog: a force-killed Vela must
not leave the runtime running.

`tests/agent-boundary.test.mjs` covers the agent desktop runtime. Its policy and
protocol checks always run. The rest drives a real Chromium: the gateway path
limit, the owner API refused from navigation and from `fetch`, another local
service refused over navigation, `fetch` and WebSocket, a redirect out of the
boundary, a popup aimed outside it, a service worker that never takes over, two
desktops with separate cookies, a view that keeps working with nothing watching
it, a real captured frame, and a browser lost mid-command. Without the browser
installed that half skips with a reason; install it with
`python scripts/setup-browser-worker.py`.

## Browser acceptance

After building the dashboard, make Playwright available in `web/` and install
its Chromium browser. A local-only installation can use
`npm --prefix web install --no-save --package-lock=false playwright` followed by
`web/node_modules/.bin/playwright install chromium` (use the `.cmd` launcher on
Windows). This does not add Playwright to the published runtime dependencies.

Run from the hub root:

```bash
node web/scripts/test-app-contract.mjs
node web/scripts/test-releases.mjs
node web/scripts/test-actions.mjs
node web/scripts/test-connections.mjs
node web/scripts/test-connected-apps.mjs
node web/scripts/test-managed-apps.mjs
node web/scripts/test-shared-ui.mjs
node web/scripts/test-surface-window.mjs
node web/scripts/test-launchpad.mjs
node web/scripts/test-rail.mjs
node web/scripts/test-dashboard.mjs
node web/scripts/test-system.mjs
node web/scripts/test-desk.mjs
node web/scripts/test-desktops.mjs
node web/scripts/test-top-bar.mjs
node web/scripts/test-agent-window.mjs
node web/scripts/test-files.mjs
node web/scripts/test-settings.mjs
node web/scripts/test-security.mjs
node web/scripts/test-chat.mjs
node web/scripts/test-automations.mjs
node web/scripts/test-phone-setup.mjs
node web/scripts/test-mobile-layout.mjs
```

The top bar suite runs against a real engine with three disposable apps from
`scripts/serve-topbar-fixtures.py` — a fixed-size calculator, a weather app
granted the top bar, and ordinary notes. It settles what only a real page can:
that there is one bar on every page, which carries an app's name only with that
app's menus and changes when another window comes forward, that the rail and the
bar have the desktop's picture behind them on every page and can be read over the
hardest ones there are (`assert-frame.mjs`), that search is the field in the middle,
small until it is used, and the page under it draws no second one, that a
window filling the stage has the only bar, that a window whose app declared
`maximizable: false` has no such button and ignores a double-click on its bar
while still being draggable, that a declared `defaultSize` seeds the window once
and a moved window stays moved across a reload, that a window nobody moved stays
where it is when it comes forward, and that a published status item is drawn from
the host's own icon, replaced rather than accumulated, refused when it breaks the
contract, still there when another window covers the app, and gone when its
window closes.

It also hands an app's own tabs to the bar of its window: they are drawn with the
host's marks and without a grant, a press only tells the app, the current tab
changes when the app says so and not before, the action beside them reaches the
app, and what breaks the contract is refused and leaves the tabs that were there.
The same row is checked on the app's own page and at a phone's width.
Screenshots go to `docs/screenshots/top-bar/`.

One thing it records rather than proves. **The maximize glyph is a square** is
asserted as "two different marks, and restore draws more outline than maximize";
the screenshots beside it are the visual record.

The Files suite runs against a real engine on a disposable data directory, so
the only share it touches is the Downloads folder that engine makes for itself.
It covers the default share, making and renaming a folder, uploading through the
page's own control, walking into a folder and back, previewing a text file as
text, deleting to the trash, and — the point of the feature — the share boundary
refusing `..`, an absolute path, a drive letter and an unknown share without
naming the real path in the refusal.

### Comparing screenshots

A change to who owns a CSS class can move something on a page it was not
supposed to touch. `web/scripts/compare-screenshots.mjs` is what that is checked
against: capture before the change, make it, capture after, compare.

```bash
node web/scripts/compare-screenshots.mjs capture /tmp/before
# make the change, then rebuild
npm --prefix web run build
node web/scripts/compare-screenshots.mjs capture /tmp/after 17734
node web/scripts/compare-screenshots.mjs compare /tmp/before /tmp/after
```

`capture` starts its own engine on a temporary data directory and takes six
surfaces at a desktop and a phone width in both themes; give it a port of its
own if one is already in use. `compare` prints the share of pixels that differ
per shot and the worst of them. Capture twice without changing anything first:
the desk draws a clock, so the floor is not zero, and a real difference is the
one that stands out above it. Crop and look at anything that does.

This does not reuse `npm --prefix web run shots`, which deliberately attaches to
a hub on port 7700 to take the README's pictures. Nothing in the test suite ever
uses the installed server.

Run browser suites sequentially because some use the same fixture server port.
The shared UI suite uses an isolated Vite fixture without API calls to check
form semantics, field labels, stale responses, retries, and action submission.
It also verifies one shared engine request across consumers and page changes,
shared error/retry state, polling cleanup, nested modal focus restoration,
keyboard containment, and pending Escape/backdrop guards at desktop/phone widths.
The Launchpad suite uses an isolated Vite fixture with disposable app records to
check All apps: the Apps and Vela sections and their contents, an uninstalled app
staying out of them, the Frequent, Running and Updates tabs with their counts,
badges and attention dots, the search field filtering the grid live with Enter
opening the first match and a "no match" state, the tile context menu opened by
right-click and Shift+F10 with focus returned to the tile, pinning from it, Escape
leaving, `Ctrl+Space` toggling All apps from another route, and no horizontal
overflow at 320, 390, 768 and 1440 pixels. Screenshots go to
`docs/screenshots/launchpad/`.
The rail suite uses an isolated Vite fixture with disposable app records to check
the narrow rail: the default pins, what is open after them with a mark for where
its window is, an app that is running without a window staying off it, many apps,
long and duplicate names, keyboard focus and selection, pin, unpin and reorder
from the rail and the app-window menus and by dragging, All apps and Settings
within reach in a short window and at 200% zoom, the shortcut sheet opening with
`?` and `Ctrl+1` opening the first pinned app, the rail lying along the bottom of
a phone on every page without covering its content, and an app's own page keeping
one rail and one bar at 390 and 320 pixels.
Screenshots go to `docs/screenshots/rail/`.
The dashboard suite checks the default destinations at desktop and phone widths
in both themes, the Vela mark putting a window away to show the desk, the desk's
navigation across reload, Back, rotation and scrolling, the board nobody has
arranged over its wallpaper at four widths, the supported
add-app sources, Settings › Desk refusing a folder that does not exist, and the
`/environments` deep link explaining itself and offering an explicit enable
action while developer tools are off. It saves screenshots under
`docs/screenshots/shared-foundations/`.
The system suite uses an isolated Vite fixture with disposable log files to
check System: developer tools off explaining itself with no logs shown, the
Overview and Logs tabs with the engine card, the file list grouped by what
wrote each log with a rotated copy under its base, the newest lines with
warnings and errors marked, search narrowing and highlighting with a "no match"
state, `/` reaching the search box, the line-count choice, the auto-refresh
switch, choosing another log, an authenticated download, Clear asking first and
only emptying the log on confirmation, and no sideways overflow at 390 pixels.
It also covers the Errors tab — one row per failure with its repeat count,
source chips, the traceback behind a disclosure, search, resolve, reopen and
delete — and building a support bundle from Overview. Screenshots go to
`docs/screenshots/system/`.
The desk suite drives the board against a disposable engine: what is on a desk
nobody has arranged, adding a widget from the library or by dropping an app on the
board, moving and resizing it with the keyboard and with a pointer, undo and redo,
saving and finding the same arrangement after a reload, Cancel putting an edit
back, the prompt when leaving with unsaved changes, removing a widget, the phone
board staying its own board, long-press reaching Arrange mode, the health widget
reporting the last sweep and running one when asked, an app's published summary in
each of its layouts, one that asks for somebody reaching the Today card, the bell
and the rail and leaving all three together, and no sideways overflow while
arranging at 320 and 390 pixels. It switches the settle transition off so geometry
is never measured mid-animation.
The settings suite checks the wide Settings window and the phone screens: one
window on the desk, named by its own bar and shown on the rail, brought forward at
the section asked for by search and deep links and kept across a reload; category
navigation, the edge-to-edge list, one section at a time with Back, Escape
stepping through the phone screens, retained form drafts, preference saving
and rollback, with disposable API responses and an in-memory desk
(`web/scripts/fixtures/desktops-mock.js`). The two compositions are checked at 320, 390, 430, 768, 860, 861
and 1440 pixels, in a short landscape window, at 200% zoom, with reduced motion
and with a stand-in open keyboard, keeping one unsent form draft through all of
them and across the crossover between them. It also checks Settings › Updates — the privacy copy naming the one anonymous
request, the switch that stops it, release notes rendered with images stripped
and links opening in a new tab — Settings › Backups & storage — the protection summary, turning
the daily schedule on and changing what it keeps, and a restore that stays
disabled until the backup's name is typed and then reports the safety copy it
took — and Settings › Health: opening the section runs nothing, Run now
lists the failing check first with a skipped one only counted, and Repair fixes
the row it was pressed on without a second sweep. It also covers the
developer-tools preference:
off by default, switching without reloading or losing an unsent message,
persisting across a reload, following another tab on the same origin, explaining
itself when a bookmark lands on a hidden section, and falling back to the
session when the browser refuses to store it. Screenshots are saved under
`docs/screenshots/settings/`.
The security suite drives app lock against a stand-in engine that models the
contract the real one enforces. It covers setting a PIN up, a refused password
and a mismatched repeat, Back through the setup steps, Lock now, wrong attempts
and the fall back to the Vela password, enrolling a pattern by dragging and by
choosing dots one at a time, a locked answer from any request restoring the lock
screen, and a short landscape window. Screenshots are saved under
`docs/screenshots/security/`. The engine's own enforcement — enrollment,
throttling, previously issued app tokens, streams and the local trust boundary —
is covered by `tests/test_security.py`, and the pattern rules the browser mirrors
are pinned by both that file and `tests/pattern.test.mjs`.
The chat suite serves the built dashboard with disposable app records, a
controlled response stream and a stand-in conversation store. It checks the
bottom composer, app mentions, keyboard input, formatted responses, stop/retry,
scrolling and offline recovery, then the durable conversation behavior: creating
and switching conversations, restoring one from its route after a reload, a
follow-up staying bound to its conversation, per-conversation drafts, search,
rename, archive/restore, permanent deletion, an unavailable conversation id, a
one-time legacy transcript import that is never repeated, a stale stream that
must not write into another conversation, and history being turned off.
Screenshots are saved under `docs/screenshots/chat/`.

Bots and rooms are covered by the Python suite (`tests/test_bots_rooms.py`) with
a deterministic fake model stream, so they need no model server. It covers the
migration of a pre-bots database and repeating that migration, profile isolation
between concurrent requests, a tool revoked between snapshot and call, a private
chat staying out of a room, bot deletion keeping its attribution, ambiguous and
out-of-room mentions, roundtable ordering, duplicate sends, cancellation and
restart, per-bot failure and retry, and history-off and purge behavior.

Check these in the browser by hand, at desktop and phone widths in both themes,
because no automated browser suite covers them yet:

1. **Bots tab** — create a bot from a starter, edit it, duplicate it and confirm
   the copy has no tools selected, archive and restore it, then delete it and
   confirm an existing chat still shows its name on the old answers.
2. **Assisted drafting** — draft instructions from a description, edit the
   result, and confirm that creating a bot still works with the model stopped.
3. **Preview** — try a bot before saving and confirm no conversation appears in
   the Chats tab afterwards.
4. **Direct chats** — two bots with different instructions answer differently in
   their own chats, each showing its own name and model.
5. **Rooms** — create a three-bot roundtable, confirm each answers once in order,
   then use mention mode and `@all`. Check the composer says who the message
   will reach, and that the `@` picker separates Bots from Apps.
6. **Stop and retry** — Stop mid-run and confirm queued bots never answer and
   partial text is kept; make one bot fail and confirm only that bot retries.
7. **Repair** — delete a bot that is in a room and confirm the room refuses to
   run and offers Edit room.
   The automations suite serves a disposable engine with the pinned Notes fixture
   installed and builds an automation the way a person would: the empty state with
   no invented activity, creating one, the step picker offering only vetted steps
   with no reachable Model Context Protocol import, the generated app-action form,
   the permission review with its Allow and Remove controls, a run that creates
   exactly one note in Notes, and 320/390/768/1024/1920 layouts in both themes for
   the list and the editor. It runs the workflow for real when the automation
   runtime is installed and says so when it is not. Screenshots are saved under
   `docs/screenshots/automations/`.
   The phone setup suite checks the welcome popup, dismissal and Settings shortcut,
   Wi-Fi enable/disable, local and hosted QR handoffs, iPhone/Android instructions,
   certificate guidance, clipboard and storage fallback, installed mode and narrow layouts. It uses the
   built UI with disposable API responses and writes screenshots under
   `docs/screenshots/phone-setup/`. Browser detection is emulated; verify the QR and
   Home Screen installation on a physical iPhone before claiming device acceptance.
   The Python phone-access tests run HTTP and HTTPS listeners on disposable loopback
   ports, verify the generated certificate chain, restrict public bootstrap routes,
   exercise password login and local-token rejection, and check restart/disable.
   They do not change OS certificate trust or expose a test server on real Wi-Fi.

The mobile-layout suite uses an isolated Vite fixture with the real shell,
composer, dialog and drawer at a phone size that reports a coarse pointer. It
checks that every touch field renders at 16 CSS pixels or more while larger
inherited text is preserved, that the viewport stays scalable and selection and
context menus are untouched, that each scrolling region owns its scrolling and
contains only vertical chaining, that a dialog and a drawer scroll their own
body while the page behind keeps its position, that a dialog and a conversation
composer stay clear of an on-screen keyboard without moving the reader away from
what they were reading, that pinch zoom is not mistaken for a keyboard, that
every page keeps its navigation along the bottom at narrow, short-landscape and
tablet split-screen sizes, and that nothing overflows horizontally at 320px or at
200% zoom.
Screenshots go to `docs/screenshots/mobile/`.

A headless browser has no on-screen keyboard, so the fixture drives a stand-in
visual viewport: the measurement service, its geometry and every layout rule
that reads it are real, but the phone hardware is not. Physical keyboard,
rotation and Home Screen behaviour still have to be accepted on a device, as
described under the acceptance matrix below.

The connection suite covers HTTPS, migration and an Ollama connection.
It also requires OpenSSL.
The connected-web-app suite also requires OpenSSL and uses a disposable HTTPS
service. It checks add/edit/remove, persistence, its own login and browser storage,
host isolation, cross-origin redirect blocking, frame-policy fallback and
desktop/phone layouts. It never connects to a user's installed services.
Browser scripts launch temporary fixture servers and save screenshots under
ignored `docs/screenshots/` paths. `VELA_TEST_PYTHON` overrides the default
`.venv` Python; `VELA_BROWSER_CHANNEL` can select an installed Chrome browser.

## Phone acceptance

Browser suites catch regressions in Vela's own layout code. They do not
reproduce a physical keyboard, a browser toolbar that hides as you scroll, or an
installed Home Screen app. Accept these on hardware, recording the device, OS
and browser version you used, with equal weight for both:

| Device  | Modes                          |
| ------- | ------------------------------ |
| iPhone  | Safari tab and Home Screen app |
| Android | Chrome tab and installed app   |

On each, exercise: opening the desk in a fresh browser state and reaching a ready
app in one tap with no menu step; keyboard open, close and dismissal; a long
draft with caret movement, selection, copy and paste; rotation with the keyboard
open; a browser toolbar appearing and disappearing; returning from another app;
scrolling to the end of a long list and inside a dialog; 200% zoom and a larger
system text size; navigation Back; and editing inside an app frame. Check a
tablet split-screen layout, a hardware keyboard where you have one, and the
workflow canvas gestures separately from page scrolling.

Record what you could not test rather than implying it passed.

Phone-size browser checks are not physical iOS/Android verification. Test a
real phone with a trusted certificate and a real Ollama service before claiming
that complete setup has been accepted. Some suites use a mock upstream.

## Server downloads

```bash
python scripts/build-server.py
python scripts/test-server-bundle.py
```

`test-server-bundle.py` starts with two update checks that need no bundle and
run in seconds: it executes the real swap script against throwaway directories
on this OS, asserting the install directory is replaced and the previous one
kept, and it runs the whole download/verify/back-up path against a local asset
server over HTTP, asserting a mismatched `.sha256` is refused *before* anything
is backed up. Neither touches a real install or a real release.

`test-windows-distribution.py` additionally checks that the flags Vela's
updater passes to the installer are the same ones that check installs with, so
an update can never run an invocation nothing has verified.

Install the maintainer build requirements first, as described in
[the developer guide](DEVELOPMENT.md#build-a-server-download). The smoke test
copies the built server outside the checkout, uses fresh data, checks the
dashboard and SDK assets, installs a fixture app, verifies storage, and runs a
real automation on the bundled Node runtime with Node removed from `PATH`. Run
`python scripts/fetch-node-runtime.py` before building, or the download ships
without automations and the smoke test says so. Build and test on each target OS;
a Windows success is not macOS/Linux acceptance.

## Documentation changes

Check Markdown links, referenced images and `git status`. Public docs must not
link to ignored plans or generated screenshots that will be missing from a
fresh clone. Keep `CHANGELOG.md` current for user/contributor-visible changes.
