"""Private Desktop child. Own a loopback socket until this device sleeps."""
import json
import os
from pathlib import Path
import socket
import stat
import sys
import threading


def lock_device(handle):
    # Do not open the same storage twice during a quick quit and relaunch.
    if os.name == "nt":
        import msvcrt
        msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
    else:
        import fcntl
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)


def bind_device(listener, directory):
    # Reuse the browser origin if available. Never connect to a port that
    # somebody else took while the device was asleep.
    port_file = directory / "port"
    try:
        previous = int(port_file.read_text(encoding="ascii"))
        if not 1024 <= previous <= 65535:
            raise ValueError()
        listener.bind(("127.0.0.1", previous))
    except (OSError, ValueError):
        listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
    port_file.write_text(str(port), encoding="ascii")
    return port


def present(path):
    # Access errors are not evidence that a folder is new.
    try:
        path.lstat()
    except FileNotFoundError:
        return False
    return True


def needs_initialization(settings):
    """Run under the device lock, before load_config creates any folders."""
    data = settings.parent
    directory = data.parent
    if present(settings):
        if not stat.S_ISREG(settings.lstat().st_mode):
            raise ValueError("Expected a settings file")
        if not isinstance(json.loads(settings.read_text(encoding="utf-8")), dict):
            raise ValueError("Expected a settings object")
        return False

    # A new device may have failed before its first start. A previously
    # opened one must never silently turn into a blank dashboard. Older
    # launchers left a dashboard profile but no initialization marker.
    profile = directory.parent.parent / ("dashboard-device-" + directory.name)
    if (present(directory / "initialized") or present(profile)
            or (present(data) and any(data.iterdir()))):
        raise ValueError("Missing saved settings")
    return True


def serve(hub, data, testing=False):
    # Never inherit the personal server's paths, network settings or credentials.
    for key in list(os.environ):
        if key.startswith("VELA_"):
            del os.environ[key]
    if not (hub / "web/dist/index.html").is_file():
        raise RuntimeError("Build the Vela dashboard before starting devices")
    if not getattr(sys, "frozen", False):
        sys.path.insert(0, str(hub))
    channel = sys.stdout
    sys.stdout = sys.stderr
    with (data.parent / "active.lock").open("a+b") as lock, socket.socket() as listener:
        lock_device(lock)
        settings = data / "settings.json"
        try:
            new_device = needs_initialization(settings)
        except (OSError, ValueError, RecursionError):
            print("missing-settings", file=channel, flush=True)
            return
        port = bind_device(listener, data.parent)
        os.environ.update(VELA_DATA_DIR=str(data), VELA_PORT=str(port), VELA_UPDATE_CAPABILITY="desktop")
        if testing:
            os.environ["VELA_CATALOG"] = str(hub / "tests/fixtures/catalog/index.json")

        import uvicorn
        from vela.settings import SettingsStore

        if new_device:
            name = (data.parent / "name").read_text(encoding="utf-8")
            SettingsStore(settings).set("identity", {"serverName": name})
        # Keep this outside data so we also detect a missing data folder
        # when restoring without the WebView profile.
        initialized = data.parent / "initialized"
        if not present(initialized):
            initialized.touch(exist_ok=False)
        from vela.api import app

        server = uvicorn.Server(uvicorn.Config(
            app, host="127.0.0.1", port=port, proxy_headers=False,
            timeout_graceful_shutdown=5, use_colors=False,
        ))

        def monitor():
            # EOF also works if the GUI crashes. No polling of PIDs or port files.
            try:
                os.read(0, 1)
            finally:
                server.should_exit = True

        threading.Thread(target=monitor, daemon=True).start()
        print(port, file=channel, flush=True)
        server.run(sockets=[listener])


if __name__ == "__main__":
    from multiprocessing import freeze_support
    freeze_support()
    if getattr(sys, "frozen", False):
        serve(Path(sys._MEIPASS), Path(sys.argv[1]), sys.argv[2] == "smoke")
    else:
        serve(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3] == "smoke")
