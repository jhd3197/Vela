"""An app that runs a program of its own, reached through /apps/{id}/.

Its server is often a few lines of a standard library, which answers a page and
hangs up without looking for a body. Run with: python -m unittest discover -s tests.
"""

import atexit
import json
import os
import shutil
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

# api.py constructs its default ASGI app on import. Keep that off the user's data.
_bootstrap = tempfile.TemporaryDirectory(prefix="vela-test-bootstrap-")
atexit.register(_bootstrap.cleanup)
os.environ["VELA_DATA_DIR"] = _bootstrap.name

from fastapi.testclient import TestClient

from scripts.fixture_apps import APPS as FIXTURE_APPS
from vela.api import create_app
from vela.config import Config
from vela.state import StateStore, pid_ctime

APP = "system-info"


class Echo(BaseHTTPRequestHandler):
    """Says what reached it, in an answer about as long as a small page."""

    def answer(self, body=b""):
        page = json.dumps({
            "headers": {name.lower(): value for name, value in self.headers.items()},
            "body": body.decode(),
            "filler": "x" * 8000,
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(page)))
        self.end_headers()
        self.wfile.write(page)

    def do_GET(self):
        self.answer()

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if "Transfer-Encoding" in self.headers:
            while size := int(self.rfile.readline(), 16):
                body += self.rfile.read(size + 2)[:size]
            self.rfile.readline()
        self.answer(body)

    do_DELETE = do_POST

    def log_message(self, *args):
        pass


class ProcessAppTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="vela-process-app-")
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        shutil.copytree(FIXTURE_APPS / APP, root / "catalog" / APP)
        config = Config(root / "data", root / "catalog", root / "no-dashboard")
        config.ensure_dirs()
        self.client = TestClient(create_app(config))
        self.addCleanup(self.client.close)
        token = self.client.get("/api/session", headers={"X-Vela-Bootstrap": "1"}).json()["token"]
        installed = self.client.post(
            f"/api/apps/{APP}/install", headers={"Authorization": "Bearer " + token}
        )
        self.assertEqual(installed.status_code, 200, installed.text)

        server = HTTPServer(("127.0.0.1", 0), Echo)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        # The server is in this process, so this is the process the app runs in.
        StateStore(config.state_file).set(APP, os.getpid(), server.server_port, pid_ctime(os.getpid()))

    def ask(self, method, **request):
        response = self.client.request(method, f"/apps/{APP}/", **request)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_a_page_is_asked_for_without_announcing_a_body(self):
        """Unread, the end of a body cuts the connection before the answer is through."""
        for _ in range(20):
            headers = self.ask("GET")["headers"]
            self.assertNotIn("transfer-encoding", headers)
            self.assertNotIn("content-length", headers)

    def test_what_is_sent_arrives_with_its_length(self):
        for method in ("POST", "DELETE"):
            with self.subTest(method=method):
                got = self.ask(method, content=b"name=Ada")
                self.assertEqual(got["body"], "name=Ada")
                self.assertEqual(got["headers"]["content-length"], "8")
                self.assertNotIn("transfer-encoding", got["headers"])
        self.assertEqual(self.ask("POST")["headers"]["content-length"], "0")

    def test_a_body_of_unknown_length_is_still_sent_in_pieces(self):
        got = self.ask("POST", content=iter([b"name=", b"Ada"]))
        self.assertEqual(got["body"], "name=Ada")
        self.assertEqual(got["headers"]["transfer-encoding"], "chunked")
        self.assertNotIn("content-length", got["headers"])


if __name__ == "__main__":
    unittest.main()
