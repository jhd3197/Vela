"""Launch two real disposable dashboards without touching an installed server."""
import json
import os
import socket
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
HUB = ROOT.parent
PYTHON = HUB / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


class Devices(unittest.TestCase):
    def launch(self, folder):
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


if __name__ == "__main__":
    unittest.main()
