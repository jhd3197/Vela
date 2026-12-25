"""Launch two real disposable dashboards without touching an installed server."""
import json
import os
import shutil
import socket
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
HUB = ROOT.parent
PYTHON = HUB / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


class DeviceFixture(unittest.TestCase):
    def dashboard(self, base):
        # Each disposable dashboard bootstraps its own local session.
        session = Request(base + "/api/session", headers={"X-Vela-Bootstrap": "1"})
        with urlopen(session, timeout=10) as response:
            token = json.load(response)["token"]

        def request(path, method="GET", payload=None, *, confirm=None):
            headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
            if confirm:
                headers["X-Vela-Confirm"] = confirm
            data = None if payload is None else json.dumps(payload).encode()
            with urlopen(Request(base + path, data, headers, method=method), timeout=10) as response:
                return json.load(response)

        return request

    def child(self, folder):
        directory = folder
        directory.mkdir(exist_ok=True)
        (directory / "name").write_text(directory.name, encoding="utf-8")
        folder = directory / "data"
        proc = subprocess.Popen(
            [str(PYTHON), "-I", str(ROOT / "scripts/device_server.py"),
             str(HUB), str(folder), "smoke"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            env=dict(os.environ, VELA_DATA_DIR=str(directory.parent / "personal"),
                     VELA_REMOTE_ACCESS="1", VELA_PORT="7700"),
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return proc

    def launch(self, folder):
        proc = self.child(folder)
        self.addCleanup(self.sleep, proc)
        port = int(proc.stdout.readline())
        base = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 30
        while True:
            try:
                with urlopen(base + "/api/health", timeout=2) as response:
                    self.assertEqual(json.load(response)["status"], "ok")
                break
            except OSError:
                if proc.poll() is not None or time.monotonic() > deadline:
                    raise
        with urlopen(base, timeout=5) as page:
            self.assertIn(b'id="root"', page.read())
        return proc, base

    def sleep(self, proc):
        proc.stdin.close()
        proc.stdout.close()
        try:
            self.assertEqual(proc.wait(timeout=20), 0)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            raise


class Devices(DeviceFixture):
    def test_sleep_one_keep_other_open_then_resume(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        a, first = self.launch(root / "a")
        _, second = self.launch(root / "b")
        self.assertNotEqual(first, second)
        self.assertTrue(any((root / "b" / "data").iterdir()))
        marker = root / "a" / "data" / "marker"
        marker.write_text("saved")
        self.sleep(a)
        with urlopen(second + "/api/health", timeout=3) as response:
            self.assertEqual(response.status, 200)
        settings = root / "a" / "data" / "settings.json"
        saved = json.loads(settings.read_text())
        self.assertEqual(saved["identity"]["serverName"], "a")
        saved["identity"]["serverName"] = "Edited"
        settings.write_text(json.dumps(saved))
        with socket.socket() as occupied:
            occupied.bind(("127.0.0.1", 0))
            occupied.listen()
            port = occupied.getsockname()[1]
            (root / "a" / "port").write_text(str(port))
            _, next_url = self.launch(root / "a")
            self.assertNotEqual(next_url, f"http://127.0.0.1:{port}")
        self.assertEqual(json.loads(settings.read_text())["identity"]["serverName"], "Edited")
        self.assertEqual(marker.read_text(), "saved")
        self.assertFalse((root / "b" / "data" / "marker").exists())
        self.assertFalse((root / "personal").exists())

    def test_layouts_and_preferences_survive_an_independent_restart(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        studio, first = self.launch(root / "Studio")
        _, second = self.launch(root / "Travel")
        home, travel = self.dashboard(first), self.dashboard(second)
        home("/api/settings", "PATCH", {
            "updates": {"check": False},
            "theme": "light", "desk": {"wallpaper": "canaima", "labels": False},
            "rail": {"pinned": ["library"]},
        })
        extra = home("/api/desktops", "POST", {"name": "Sketches"})
        travel("/api/settings", "PATCH", {
            "theme": "dark", "desk": {"wallpaper": "choroni", "labels": True},
            "rail": {"pinned": ["ask"]},
        })

        def check_device(api, name, theme, wallpaper, labels, pin):
            updates = api("/api/updates")
            self.assertEqual(updates["capability"], "desktop")
            self.assertIs(updates["check"], name == "Travel")
            self.assertFalse(api("/api/updates/job")["rollback"])
            prefs = api("/api/settings")
            self.assertEqual(prefs["identity"]["serverName"], name)
            self.assertEqual(prefs["theme"], theme)
            self.assertEqual(prefs["rail"]["pinned"], [pin])
            self.assertEqual(prefs["desk"]["wallpaper"], wallpaper)
            self.assertIs(prefs["desk"]["labels"], labels)
            return {item["id"]: item["name"] for item in api("/api/desktops")["desktops"]}

        before = check_device(home, "Studio", "light", "canaima", False, "library")
        self.assertEqual(before[extra["id"]], "Sketches")
        self.sleep(studio)
        peer = check_device(travel, "Travel", "dark", "choroni", True, "ask")
        self.assertEqual(list(peer.values()), ["Desktop 1"])
        _, reopened = self.launch(root / "Studio")
        after = check_device(self.dashboard(reopened), "Studio", "light", "canaima", False, "library")
        self.assertEqual(after, before)
        self.assertEqual(check_device(travel, "Travel", "dark", "choroni", True, "ask"), peer)

    def test_backup_restore_and_undo_affect_only_the_selected_device(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        studio, first = self.launch(root / "Studio")
        _, second = self.launch(root / "Travel")
        home, travel = self.dashboard(first), self.dashboard(second)
        travel("/api/settings", "PATCH", {"theme": "dark"})
        home("/api/settings", "PATCH", {"theme": "light"})
        saved = home("/api/backups", "POST")["name"]
        home("/api/settings", "PATCH", {"theme": "dark"})
        extra = home("/api/desktops", "POST", {"name": "Sketches"})

        def restore(api, name):
            path = f"/api/backups/{name}"
            self.assertTrue(api(path + "/verify", "POST")["ok"])
            report = api(path + "/restore", "POST", confirm="restore")
            self.assertIn("settings.json", report["restored"])
            self.assertIn("desktops.sqlite", report["restored"])
            return report["safety"]

        safety = restore(home, saved)
        self.assertEqual(home("/api/settings")["theme"], "light")
        self.assertEqual(len(home("/api/desktops")["desktops"]), 1)
        self.sleep(studio)
        self.assertEqual(travel("/api/settings")["theme"], "dark")
        _, reopened = self.launch(root / "Studio")
        home = self.dashboard(reopened)
        self.assertEqual(home("/api/settings")["theme"], "light")
        self.assertEqual(len(home("/api/desktops")["desktops"]), 1)
        restore(home, safety)
        self.assertEqual(home("/api/settings")["theme"], "dark")
        self.assertIn(extra["id"], [d["id"] for d in home("/api/desktops")["desktops"]])
        self.assertEqual(travel("/api/backups")["backups"], [])
        self.assertEqual(len(travel("/api/desktops")["desktops"]), 1)
        self.assertEqual(travel("/api/settings")["identity"]["serverName"], "Travel")

    def test_incomplete_restore_does_not_initialize_a_blank_device(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        device = root / "Studio"
        studio, first = self.launch(device)
        self.dashboard(first)("/api/settings", "PATCH", {"theme": "light"})
        self.sleep(studio)
        data = device / "data"
        settings = data / "settings.json"
        saved = settings.read_bytes()
        port = (device / "port").read_bytes()

        def refused():
            with self.child(device) as child:
                output, _ = child.communicate(timeout=30)
            self.assertEqual(output.strip(), b"missing-settings")
            self.assertEqual((device / "port").read_bytes(), port)

        data.rename(root / "offline")
        refused()
        self.assertFalse(data.exists())
        data.mkdir()
        refused()
        self.assertEqual(list(data.iterdir()), [])
        data.rmdir()
        (root / "offline").rename(data)
        settings.unlink()
        refused()
        self.assertFalse(settings.exists())
        for invalid in (b"{", b"[]", b"\xff"):
            settings.write_bytes(invalid)
            refused()
            self.assertEqual(settings.read_bytes(), invalid)
        settings.write_bytes(saved)

        # Restore the closed device under a new library without browser
        # caches, then reopen the saved desktop with its original settings.
        restored = root / "Viaje · copia" / device.name
        shutil.copytree(device, restored)
        _, reopened = self.launch(restored)
        api = self.dashboard(reopened)
        self.assertEqual(api("/api/settings")["theme"], "light")
        api("/api/settings", "PATCH", {"theme": "dark"})
        self.assertEqual(settings.read_bytes(), saved)


if __name__ == "__main__":
    unittest.main()
