"""The app factory: build the services, mount the routers, own the boundary.

No route is defined here. `vela/router_registry.py` holds the ordered mount
table and each router module owns its own paths, so what this file does is
build the services once, hand each router the ones it asked for, register the
three exception handlers and drive the process lifetime.

The error handlers are the boundary. A service raises a `vela.errors_http`
error and this renders it; nothing below here imports FastAPI to refuse a
request.
"""

import asyncio
import os
import signal
import threading
import logging
import traceback

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from . import __version__
from .assistant import Assistant
from .bots import BotStore
from .conversations import ConversationStore
from .rooms import Rooms
from .backups import KEEP_BACKUPS, BackupStore
from .config import Config, load_config
from .desk import CORE_WIDGET_TYPES
from .desktops import Desktops, Gateway
from .agent_runs.service import AgentRuns
from .editors import Editors
from .terminals import Terminals
from .usage import UsageStore
from .files import Files
from .snooze import SnoozeStore
from .weather import Weather
from .doctor import Doctor
from .errors import ErrorStore
from .support_bundle import SupportBundle
from .updates import UpdateChecker, UpdateJob, startup_report
from .notify import Notifier, NotifyScheduler
from .registry import Registry
from .router_registry import ROUTERS
from .runners import current_platform, get_runner
from .settings import SettingsStore
from .themes import Themes
from .system_metrics import SystemMetrics
from .state import StateStore
from .wallpaper import Wallpaper
from .widgets import Widgets
from .auth import Auth
from .app_storage import AppStorage
from .errors_http import VelaError
from .agent_runs.approvals import ApprovalPending
from .app_services import AppServices
from .lifecycle import Lifecycle
from .loop import BackgroundThread
from .managed.gateway import GatewaySessions, ManagedGateway
from .managed.service import ManagedApps
from .managed.store import ManagedStore
from .managed.supervisor import ManagedSupervisor, RECONCILE_INTERVAL_SECONDS
from . import loop_registry
from .logging_setup import audit
from .logs import LogStore
from .connections import Connections
from .catalog import Catalog
from .releases import Releases
from .actions import Actions
from .connected_apps import ConnectedApps
from .companions import Companions
from .phone_access import PhoneAccess
from .devices import Devices
from .automations import Automations


LOG = logging.getLogger(__name__)


def create_app(config: Config | None = None, *, connection_transport=None,
               companion_transport=None, companion_launcher=None) -> FastAPI:
    # Loops register themselves as they are constructed, process-wide. Mark
    # where this server's begin, so its shutdown stops its own and never those
    # of another app built in the same process — which the test suite does.
    _loops_before = loop_registry.snapshot()
    config = config or load_config()
    state = StateStore(config.state_file)
    platform = current_platform()
    registry = Registry(config, state, platform)
    runner = get_runner(platform)
    settings = SettingsStore(config.settings_file)
    notifier = Notifier(settings)
    scheduler = NotifyScheduler(notifier, registry, config)
    # The certificate belongs to phone access, so the metrics ask rather than
    # import: `secure` is read at snapshot time, after `phone_access` exists.
    system_metrics = SystemMetrics(
        config, settings, secure=lambda: bool(getattr(app.state, "phone_access", None) and app.state.phone_access.origin)
    )
    usage = UsageStore(config.data_dir / "usage.json")
    weather = Weather(settings)
    files = Files(config, settings)
    wallpaper = Wallpaper(config.data_dir)
    # Bundled themes are read and validated here, at startup: one that fails is
    # a build mistake, and finding it when a user picks it is too late.
    themes = Themes(config.data_dir)
    conversations = ConversationStore(config.data_dir / "chat.sqlite")
    bots = BotStore(config.data_dir / "chat.sqlite")
    assistant = Assistant(settings, registry, state, config, conversations, bots=bots)
    rooms = Rooms(conversations, bots, assistant)
    # A process that stopped mid-answer cannot finish it. Say so on the way back
    # up rather than showing a run that will never move again.
    conversations.interrupt_stale_runs()
    backups = BackupStore(config, keep=(settings.get("backups") or {}).get(
        "schedule", {}).get("keep", KEEP_BACKUPS))
    logs = LogStore(config.logs_dir)
    auth = Auth(config)
    storage = AppStorage(config.data_dir / "app-data.sqlite")
    def _known_widget_types() -> set[str]:
        """Core types plus one per widget each installed app declares.

        A board may only name a type that exists right now, so uninstalling an
        app takes its widgets off the desk instead of leaving a frame that can
        never render."""
        known = set(CORE_WIDGET_TYPES)
        for summary in registry.list_apps():
            if not summary.get("installed"):
                continue
            for declared in summary.get("widgets") or []:
                widget_id = declared.get("id") if isinstance(declared, dict) else None
                if isinstance(widget_id, str) and widget_id:
                    known.add(f"{summary['id']}:{widget_id}")
        for summary in companions.list_apps():
            for declared in summary["widgets"]:
                known.add(f"{summary['id']}:{declared['id']}")
        return known

    def _desk_cards() -> list[dict[str, str]]:
        """What installed apps have to show on a desk nobody has arranged.

        The apps on the rail come first, in the order they are there: pinning an
        app is how somebody says which ones they use. An app that has published
        nothing is not offered, because a card whose only line is "open me" is
        not worth its room."""
        rail = settings.get("rail") or {}
        place = {app_id: index for index, app_id in enumerate(rail.get("pinned") or [])}
        offered = [entry for entry in widgets.all()["widgets"] if entry.get("summary")]
        offered.sort(key=lambda entry: (place.get(entry["appId"], len(place)),
                                        str(entry["appName"]).casefold()))
        return [
            {
                "type": f"{entry['appId']}:{entry['id']}",
                "app": entry["appId"],
                "widget": entry["id"],
                "layout": entry["layout"],
            }
            for entry in offered
        ]

    # Desktops own the desk. `desk.json` is read once, on the way up, and then
    # left alone: there is one writable copy of a board, not two. An open window
    # binds to the installation it opened against, which app storage knows.
    desktops = Desktops(
        config.data_dir,
        known_types=lambda: _known_widget_types(),
        desk_cards=lambda: _desk_cards(),
        settings=settings,
        wallpaper=wallpaper,
        storage=storage,
        auth=auth,
        registry=registry,
        log=lambda message: print(f'[vela] {message}', flush=True),
        # The one origin the managed browser is allowed to talk to. `__main__`
        # records the port it bound; a server started another way falls back to
        # the documented one.
        origin=f"http://127.0.0.1:{os.environ.get('VELA_PORT', '7700')}",
    )
    # One guard, given to every service that can change something. For a person
    # it answers None and nothing changes; for an agent it returns the check
    # that service runs inside its own write transaction.
    guard = desktops.effect_guard
    # Every app-scoped request passes the gateway before a handler sees it, so
    # an operation nobody classified is refused rather than reaching one.
    auth.gateway = Gateway(desktops).check
    connected_apps = ConnectedApps(storage)
    app_services = AppServices(registry, auth, storage, guard=guard)
    connections = Connections(registry, storage, transport=connection_transport, guard=guard)
    # Surface views fetch their documents through this. Attached rather than
    # passed: the connection service is built from the desktop guard above.
    desktops.connections = connections
    lifecycle = Lifecycle(config, registry, state, runner, platform, auth, storage, desktops)
    catalog = Catalog(config)
    registry.catalog = catalog
    # Managed web apps: existing self-hosted servers Vela installs and runs.
    # Built here rather than inside the lifecycle because they are a separate
    # profile with a separate identity space -- an SDK app's manifest, storage
    # and bridge grants mean nothing to one, and it must not inherit them.
    managed_store = ManagedStore(config.data_dir)
    gateway_sessions = GatewaySessions()
    managed_supervisor = ManagedSupervisor(
        managed_store, runner, logs_dir=config.logs_dir,
        public_url=lambda app_id: managed.origin_for(app_id),
    )
    managed = ManagedApps(
        config, store=managed_store, supervisor=managed_supervisor,
        sessions=gateway_sessions, registry=registry, connected_apps=connected_apps,
    )
    # A signed-out or locked Vela session must not leave an app open behind it.
    # The auth layer already knows when that happens; this is the one place that
    # says what it means for the app gateway.
    auth.on_session_ended = managed.revoke_owner
    releases = Releases(config, lifecycle, app_services, catalog)
    actions = Actions(lifecycle, app_services, guard=guard)
    # An agent run invoking a named action goes through this same service, with
    # its own caller identity and its own grant check. Attached here because the
    # action service is built from services that are built from desktops.
    desktops.actions = actions
    # Tasks an agent desktop carries out. Created after actions because a run
    # invoking a named action goes through that service.
    agent_runs = AgentRuns(
        desktops, config.data_dir, settings=settings, notifier=notifier,
        config=config,
        log=lambda message: print(f'[vela] {message}', flush=True),
    )
    # Terminals: a shell inside the bot's own computer, controller mode only.
    # Attached after the run service because it reports its comings and goings
    # on the desktop event line.
    terminals = Terminals(
        desktops, config, log=lambda message: print(f'[vela] {message}', flush=True)
    )
    desktops.terminals = terminals
    # Editors: the workspace's files and a plain-text editor window, the same
    # mode's second gift to the bot's computer. Attached the same way, after
    # the run service because its comings and goings ride the same event line.
    editors = Editors(
        desktops, files, config, log=lambda message: print(f'[vela] {message}', flush=True)
    )
    desktops.editors = editors
    snooze = SnoozeStore(config.data_dir / "snooze.json")
    devices = Devices(config.data_dir / "devices.json")
    # Crashed managed services are restarted here, on a thread: a reconcile tick
    # stops processes and probes HTTP endpoints, which would otherwise block the
    # event loop everything else in this server shares.
    managed_reconciler = BackgroundThread(
        "managed.reconcile", RECONCILE_INTERVAL_SECONDS, managed.reconcile,
        first_delay_s=RECONCILE_INTERVAL_SECONDS,
    )
    widgets = Widgets(storage, registry, actions, snooze, guard=guard)
    # Desktop apps on this computer that register themselves. Vela polls them
    # on its own thread; they never call Vela.
    companions = Companions(config, storage, widgets, notifier=notifier,
                            transport=companion_transport, launcher=companion_launcher)
    widgets.companions = companions
    automations = Automations(config, registry, actions, notifier, settings,
                              log=lambda message: print(f'[vela] {message}', flush=True))
    updates = UpdateChecker(config, __version__, settings=settings)
    doctor = Doctor(config, state=state, registry=registry, settings=settings,
                    backups=backups, assistant=assistant, catalog=catalog, updates=updates)
    # Attached rather than passed: Doctor is built before the run service, and
    # reordering the assembly for two optional checks would be the tail wagging
    # the dog.
    doctor._desktops = desktops
    doctor._runs = agent_runs
    errors = ErrorStore(config.data_dir / "diagnostics.sqlite")
    update_job = UpdateJob(config, updates, backups=backups)
    support = SupportBundle(config, version=__version__, registry=registry, settings=settings,
                            errors=errors, doctor=doctor, automations=automations,
                            desktops=desktops, runs=agent_runs)
    # The scheduler runs the sweep daily and once after startup, and announces
    # a check that newly fails.
    scheduler.attach_doctor(doctor)
    scheduler.attach_backups(backups, settings)
    scheduler.attach_updates(updates)
    scheduler.attach_update_job(update_job, registry=registry,
                                automations=automations, doctor=doctor)

    # Every process-lifetime loop these services built, in construction order.
    # The hooks below drive this rather than a hand-written list, so a loop
    # added to a service cannot be forgotten at shutdown.
    background_loops = loop_registry.since(_loops_before)

    app = FastAPI(title="vela", version=__version__)
    app.middleware("http")(auth.middleware)
    # Added after the auth middleware and therefore *outside* it: Starlette
    # builds the stack with the most recently added first. That order is the
    # whole isolation story for managed apps. A request whose Host names an app
    # is answered by the gateway and never reaches Vela's auth layer, its
    # routers or its API, so `memos.apps.localhost/api/apps` is Memos's path
    # rather than a way into this hub.
    app.add_middleware(
        ManagedGateway,
        resolve=managed.resolve_for_gateway,
        sessions=gateway_sessions,
        domains=lambda: config.app_domains,
        hub_origin=lambda: (config.public_origin or auth.phone_origin
                            or "http://localhost"
                            + ("" if config.app_gateway_port == 80
                               else f":{config.app_gateway_port}")),
        owner_valid=auth.owner_still_signed_in,
        attach=lambda gateway: setattr(app.state, "managed_gateway", gateway),
    )

    # Kept on `app.state` because something outside this factory reads them:
    # the tray, the test suite and `vela/desktop.py` all look here.
    app.state.automations = automations
    app.state.desktops = desktops
    app.state.devices = devices
    # The managed-app service and its gateway sessions. Read by the tray, the
    # test suite and the shutdown hook below.
    app.state.managed_apps = managed
    app.state.managed_sessions = gateway_sessions
    app.state.companions = companions
    app.state.agent_runs = agent_runs
    app.state.terminals = terminals
    app.state.editors = editors
    phone_access = PhoneAccess(app, config, auth)
    app.state.phone_access = phone_access

    def request_shutdown() -> None:
        """Ask the server to exit so the apply script can replace its files.

        The tray controller owns the real stop; without it (a console server)
        signalling the process is the equivalent. Either way the script is
        already running and waiting for this pid to go.
        """
        controller = getattr(app.state, "server_controller", None)
        if controller is not None:
            threading.Thread(target=controller.stop, daemon=True).start()
            return
        os.kill(os.getpid(), signal.SIGTERM)

    # What a router may ask for, by the name its factory uses. A router that
    # names something not here fails at startup rather than at the first
    # request, which is the point of building the table in one place.
    services = {
        "actions": actions,
        "agent_runs": agent_runs,
        "app_services": app_services,
        "assistant": assistant,
        "auth": auth,
        "automations": automations,
        "backups": backups,
        "bots": bots,
        "catalog": catalog,
        "companions": companions,
        "config": config,
        "connected_apps": connected_apps,
        "connections": connections,
        "conversations": conversations,
        "desktops": desktops,
        "devices": devices,
        "doctor": doctor,
        "errors": errors,
        "files": files,
        "lifecycle": lifecycle,
        "logs": logs,
        "managed": managed,
        "notifier": notifier,
        "phone_access": phone_access,
        "platform": platform,
        "registry": registry,
        "releases": releases,
        "request_shutdown": request_shutdown,
        "rooms": rooms,
        "runs": agent_runs,
        "settings": settings,
        "snooze": snooze,
        "state": state,
        "themes": themes,
        "support": support,
        "system_metrics": system_metrics,
        "update_job": update_job,
        "update_report_state": lambda: getattr(app.state, "update_report", None),
        "updates": updates,
        "usage": usage,
        "weather": weather,
        "widgets": widgets,
    }
    for spec in ROUTERS:
        app.include_router(spec.build(services))

    # Say plainly what a restart did to work that was in flight, rather than
    # leaving a row that claims to still be running.
    for note in [agent_runs.prepare()]:
        if note["interrupted"]:
            LOG.info("desktops: %s task(s) were interrupted by a restart", note["interrupted"])
        if any(note["cleaned"].values()):
            LOG.info("desktops: cleaned up %s expired item(s)", sum(note["cleaned"].values()))
    # Import the existing desk before anything can read a desktop, and sweep
    # wallpaper files a crash may have left unreferenced.
    _desktop_migration = desktops.prepare()
    for note in _desktop_migration["notes"]:
        LOG.info("desktops: %s", note)

    @app.exception_handler(VelaError)
    async def vela_error(request, exc: VelaError):
        """Every expected failure, rendered once.

        `detail` is what it always was; `code` and `status` ride along. A few
        errors carry a header that means something to the caller — a desk
        conflict names the revision to reload — so the error brings it rather
        than each route remembering to attach one.
        """
        return JSONResponse(exc.to_body(), status_code=exc.status,
                            headers=exc.headers)

    @app.exception_handler(ApprovalPending)
    async def approval_pending(request, exc):
        """202: accepted for a decision, and nothing written.

        Deliberately not an error. A change waiting for its owner is not a
        change that failed, and an app told "failed" learns to give up on the
        thing it should be waiting for.
        """
        return JSONResponse(
            {
                "pending": exc.record,
                "detail": exc.record["summary"]["headline"],
            },
            status_code=202,
        )

    @app.exception_handler(Exception)
    async def record_unhandled(request, exc):
        # Record it, then answer the way an unhandled error is answered. The
        # record is a side effect: it must not change what the caller sees, and
        # a failure to write it must not replace the original failure.
        try:
            errors.record(
                "server",
                f"{exc}",
                type_=type(exc).__name__,
                traceback="".join(
                    traceback.format_exception(type(exc), exc, exc.__traceback__)
                ),
                endpoint=request.url.path,
            )
        except Exception:  # noqa: BLE001 - never mask the original failure
            pass
        raise exc

    @app.on_event("startup")
    async def start_managed_apps() -> None:
        """Finish what a crash interrupted, then honour each app's own choice.

        Recovery runs before anything starts. An update that did not reach its
        commit is undone and an interrupted restore is resolved while nothing is
        writing, because starting an app onto half-restored data is how a
        recoverable problem becomes a lost database.
        """
        for note in await asyncio.to_thread(managed.recover):
            LOG.warning("managed: %s %s: %s", note["id"], note["operation"], note["outcome"])
        for note in await asyncio.to_thread(managed.start_enabled):
            LOG.info("managed: %s %s", note["id"], note["outcome"])

    @app.on_event("shutdown")
    async def stop_managed_apps() -> None:
        # Stopping is what keeps the next start clean: an orphan still holds the
        # port and the database. The startup preference is untouched, so an app
        # that was set to come back still does.
        stopped = await asyncio.to_thread(managed.stop_all)
        if stopped:
            LOG.info("managed: stopped %s service(s)", len(stopped))
        gateway = getattr(app.state, "managed_gateway", None)
        if gateway is not None:
            await gateway.aclose()

    @app.on_event("startup")
    async def start_automations() -> None:
        await automations.start()

    @app.on_event("shutdown")
    async def stop_automations() -> None:
        await automations.stop()

    @app.on_event("startup")
    async def restore_phone_access() -> None:
        await phone_access.restore()

    @app.on_event("shutdown")
    async def stop_phone_access() -> None:
        await phone_access.stop()

    @app.on_event("startup")
    async def report_update() -> None:
        # The process that applied the update is gone; its journal is the only
        # record of what it was doing.
        report = startup_report(config, __version__)
        if report is None:
            return
        app.state.update_report = report
        if report["outcome"] == "updated":
            audit("update", f"applied to={report['to']}")
        else:
            LOG.warning("the last update did not finish: %s", report)

    @app.on_event("startup")
    async def start_scheduler() -> None:
        # The loop everything asynchronous in this server belongs to. Recorded
        # because the browser runtime's pipes and futures live on it, and work
        # scheduled from another thread has to come back here rather than
        # awaiting on a loop that is not the one reading the worker.
        app.state.loop = asyncio.get_running_loop()
        scheduler.start()
        system_metrics.start()
        # Anything registered that nothing above started — a loop somebody
        # added to a service and did not wire here. `start()` is idempotent and
        # a loop whose `run_while` says no declines, so this is a backstop
        # rather than a second startup path.
        for background in background_loops:
            background.start()
        managed_reconciler.start()

    @app.on_event("shutdown")
    async def stop_scheduler() -> None:
        managed_reconciler.stop()
        await scheduler.stop()
        await system_metrics.stop()
        # In reverse construction order, and after the two above have flushed
        # what they hold. Stopping a loop that never started does nothing.
        # Each one is named on the way out, so a shutdown that hangs says which
        # loop it is waiting for rather than leaving it to be guessed.
        for background in reversed(background_loops):
            stopped = background.stop()
            if stopped is not None:
                await stopped
            LOG.info("loop stopped: %s", background.name)
        # Tasks first, then the browser they were working in: a run that is
        # still dispatching into a closing browser is the one thing worse than a
        # run that stops.
        await agent_runs.stop()
        # Then every shell a terminal left open. Nothing a bot was running
        # outlives the server that started it.
        terminals.stop_all()
        # And every editor window, which closes the same way: windows do not
        # survive a restart, and the files they showed were on disk all along.
        editors.stop_all()
        # A browser left running with nobody to stop it is the thing the
        # worker's own watchdog is a backstop for; this is the ordinary path.
        await desktops.stop_runtime()

    return app


app = create_app()
