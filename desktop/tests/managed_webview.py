"""Exercise a packaged device pair inside actual Windows WebView2 windows."""

import argparse
from contextlib import contextmanager, ExitStack
import json
import os
from pathlib import Path
from queue import Queue
import shutil
import socket
import subprocess
import tempfile
import threading
import time

from managed_test import fixture_build, install_fixture
from runtime_test import DeviceFixture

HERE = Path(__file__).resolve().parent
APP = f"/api/managed/{fixture_build.APP_ID}"


def stage(tmp, driver, bundle):
    # Only instrument the disposable dashboard. Never modify a distribution.
    exe = tmp / "test-devices.exe"
    shutil.copy2(driver, exe)
    shutil.copytree(bundle / "VelaDevice", tmp / "VelaDevice")
    web = tmp / "VelaDevice/_internal/web/dist"
    shutil.copy2(HERE / "managed-dashboard.js", web / "assets/device-test.js")
    index = web / "index.html"
    html = index.read_text(encoding="utf-8")
    assert html.count("</head>") == 1
    script = '<script src="/assets/device-test.js"></script>'
    index.write_text(html.replace("</head>", script + "</head>"), encoding="utf-8")
    return exe


def library(process):
    states = Queue()

    def receive():
        try:
            for line in process.stdout:
                if line.startswith("VELA_TEST "):
                    states.put(json.loads(line.removeprefix("VELA_TEST ")))
        finally:
            states.put({"failure": "library driver exited"})

    threading.Thread(target=receive, daemon=True).start()

    def step(*, expected_error=None, **command):
        if command:
            process.stdin.write(json.dumps(command) + "\n")
            process.stdin.flush()
        state = states.get(timeout=80)
        assert not (state.get("failure") or state.get("problem")), state
        if expected_error:
            assert expected_error in state["error"], state
        else:
            assert not state.get("error"), state
        print("PASS", command or "library", state["count"], flush=True)
        return state

    return step


class Device:
    def __init__(self, root, opened, name, package=None):
        self.name = name
        assert f"Sleep {name}" in opened["buttons"]
        self.folder = next(
            p
            for p in (root / "devices").iterdir()
            if (p / "name").read_text(encoding="utf-8") == name
        )
        self.files = (
            self.folder
            / "data/managed"
            / fixture_build.APP_ID
            / "data/store/attachments"
        )
        if not package:
            assert not (self.files / "write.txt").exists()
        self.start(package=package)
        self.seen = self.observe([name])
        if package:
            # A restore must read existing data, even if the database is empty.
            # Never let the fixture seed a fresh note from the snapshot.
            (self.files / "write.txt").unlink()

    @property
    def port(self):
        port = int((self.folder / "port").read_text())
        assert 1024 <= port <= 65535
        return port

    def start(self, package=None):
        self.hub = DeviceFixture().dashboard(f"http://127.0.0.1:{self.port}")
        if package:
            install_fixture(self.hub, package)
            self.files.mkdir(parents=True, exist_ok=True)
            (self.files / "write.txt").write_text(self.name)
        self.hub(APP + "/start", "POST")

    def observe(self, notes, peer=None):
        # A restored snapshot includes an old report. Require the new port,
        # or a fresh read in the same continuously signed-in peer frame.
        last = None
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            try:
                last = json.loads((self.files / "seen.json").read_text())
                fresh = peer is None or (
                    last["run"] == peer["run"] and last["count"] > peer["count"]
                )
                if fresh and last["port"] == self.port and last["notes"] == notes:
                    assert last["file"] == notes[-1] and last["user"] == "tester", last
                    assert last["edge"] and last["framed"], last
                    print("PASS WebView2", self.name, notes, last["count"], flush=True)
                    return last
            except (OSError, ValueError):
                pass  # The frame may still be writing the report.
            time.sleep(0.25)
        progress = self.files / "progress.txt"
        raise AssertionError(
            (
                self.name,
                last,
                progress.read_text() if progress.exists() else "no frame report",
            )
        )

    def check_session(self):
        self.seen = self.observe([self.name], peer=self.seen)


def sleep_pair(step):
    assert step(click="Sleep all")["sleepGroup"] == ["Studio", "Travel"]
    stopped = step(click="Sleep devices")["buttons"]
    for name in ("Studio", "Travel"):
        assert f"Wake and open {name}" in stopped


def exercise(root, step, package):
    assert step()["count"] == 0
    # Only the temporary bundle is affected. The first Create must save a
    # complete record even when the runtime cannot be found until retry.
    runtime = root.parent / "VelaDevice"
    offline = runtime.rename(root.parent / "missing-runtime")
    try:
        failed = step(name="Studio", expected_error="can’t find its device server")
        assert failed["count"] == 1 and "Try again" in failed["buttons"]
        assert "Wake and open Studio" in failed["buttons"]
        (saved,) = (root / "devices").iterdir()
        assert not (saved / "port").exists()
        assert (saved / "initialized").is_file()
        settings = json.loads(
            (saved / "data/settings.json").read_text(encoding="utf-8")
        )
        assert settings["identity"]["serverName"] == "Studio"
    finally:
        offline.rename(runtime)
    opened = step(click="Try again")
    assert opened["count"] == 1
    studio = Device(root, opened, "Studio", package)
    assert studio.folder == saved
    step(click="New device")
    travel = Device(root, step(name="Travel"), "Travel", package)
    snapshots = APP + "/snapshots"
    original = studio.hub(snapshots, "POST", {"note": "Original"})
    step(click="Sleep Studio")
    (studio.files / "write.txt").write_text("Later")
    step(click="Wake and open Studio")
    studio.start()
    studio.observe(["Studio", "Later"])
    travel.check_session()

    result = studio.hub(f"{snapshots}/{original['id']}/restore", "POST", {})
    assert result["safety"]
    old = studio.port
    step(click="Sleep Studio")
    assert not (studio.files / "write.txt").exists()
    with socket.socket() as reserved:
        reserved.bind(("127.0.0.1", old))
        reserved.listen()
        step(click="Wake and open Studio")
        assert studio.port not in (old, studio.seen["port"])
        studio.start()
        restored = studio.observe(["Studio"])
        assert restored["run"] != studio.seen["run"]
        travel.check_session()
    sleep_pair(step)
    return {d.name: (d.folder.name, d.port) for d in (studio, travel)}


@contextmanager
def launch(exe, root):
    env = dict(os.environ, VELA_SMOKE_ROOT=str(root), VELA_TEST_PIPE="1")
    env.pop("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", None)
    env.pop("WEBVIEW2_USER_DATA_FOLDER", None)
    with subprocess.Popen(
        [exe, "--smoke-devices"],
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        cwd=exe.parent,
        creationflags=subprocess.CREATE_NO_WINDOW,
    ) as process:
        try:
            yield library(process)
        finally:
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=10)
            time.sleep(2)  # WebView2 releases its profile after the shell exits.


def run(tmp, driver, bundle):
    exe = stage(tmp, driver, bundle)
    package = fixture_build.build_package(
        tmp / "app", page_script=HERE / "managed-guest.js"
    )
    root = tmp / "profiles"
    root.mkdir()
    with launch(exe, root) as step:
        saved = exercise(root, step, package)

    # Only the closed devices tree should be needed. Make the original
    # paths and installation source unavailable and start with no WebViews.
    offline = (root / "devices").rename(tmp / "original-devices")
    (tmp / "app").rename(tmp / "offline-package")
    restored = tmp / "Biblioteca · restaurada"
    shutil.copytree(offline, restored / "devices")
    with ExitStack() as stack:
        for _, port in saved.values():
            reserved = stack.enter_context(socket.socket())
            reserved.bind(("127.0.0.1", port))
            reserved.listen()
        with launch(exe, restored) as step:
            assert step()["count"] == len(saved)
            for name, (device_id, port) in saved.items():
                device = Device(restored, step(click=f"Wake and open {name}"), name)
                assert device.folder.name == device_id and device.port != port
                assert (restored / f"dashboard-device-{device_id}").is_dir()
            sleep_pair(step)
    assert not (root / "devices").exists()
    print("PASS both managed apps reopened under new paths, profiles and ports")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "driver", type=Path, help="bundled-runtime,smoke-test executable"
    )
    parser.add_argument("bundle", type=Path, help="directory containing VelaDevice")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(
        prefix="vela-webview-", ignore_cleanup_errors=True
    ) as temp:
        run(Path(temp), args.driver, args.bundle)
    print("PASS native device recovery and independent managed login")
