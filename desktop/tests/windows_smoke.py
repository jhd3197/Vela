"""Build with cargo build --features smoke-test before running this on Windows."""

import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import threading
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/api/health":
            available = self.server.ready.is_set()
            self.server.probed.set()
            body = (b'{"status":"ok","version":"fixture"}'
                    if available else b'{"status":"ok"}')
            kind = "application/json"
        elif self.path == "/":
            self.server.requested.set()
            body = b"""<!doctype html><title>Test</title><script>
            document.cookie = 'workspace=' + location.port + ';path=/';
            localStorage.setItem('workspace',location.port);
            fetch('/written').then(() => fetch('/check'));
            </script>"""
            kind = "text/html"
        else:
            if self.path == "/written":
                self.server.both_written.wait(timeout=30)
            if self.path == "/check":
                self.server.cookie = self.headers.get("Cookie")
                self.server.loaded.set()
            body, kind = b"ok", "text/plain"
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def start(server, cleanup):
    server.server_activate()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    cleanup.callback(server.shutdown)


def main():
    app = (Path(sys.argv[1]).resolve() if len(sys.argv) == 2 else
           Path(__file__).resolve().parents[1] / "src-tauri/target/debug/vela-desktop.exe")
    # Windows PE subsystem 2 (GUI) avoids allocating a console on double-click.
    with app.open("rb") as binary:
        binary.seek(0x3C)
        header, = struct.unpack("<I", binary.read(4))
        binary.seek(header + 24 + 68)
        assert binary.read(2) == b"\x02\x00", "Desktop would open a console"
    with ExitStack() as cleanup:
        profile = cleanup.enter_context(
            tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        )
        servers = []
        both_written = threading.Barrier(2)
        for _ in range(2):
            server = cleanup.enter_context(
                ThreadingHTTPServer(("127.0.0.1", 0), Handler, bind_and_activate=False)
            )
            # Bind both ports now, but leave Home without a listener until Work
            # has rendered. The first Home connection must actually be refused.
            server.server_bind()
            server.both_written = both_written
            server.loaded = threading.Event()
            server.probed = threading.Event()
            server.ready = threading.Event()
            server.requested = threading.Event()
            if servers:
                server.ready.set()
                start(server, cleanup)
            servers.append(server)
        env = dict(
            os.environ,
            VELA_SMOKE_ROOT=profile,
            VELA_PORT=str(servers[0].server_port),
            VELA_WORK_PORT=str(servers[1].server_port),
        )
        env.pop("WEBVIEW2_USER_DATA_FOLDER", None)
        startup = subprocess.STARTUPINFO()
        startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startup.wShowWindow = subprocess.SW_HIDE
        proc = subprocess.Popen([str(app), "--smoke-test"], env=env, startupinfo=startup)
        try:
            home, work = servers
            # Allow the very first WebView2 startup on a fresh Windows runner.
            # Home has no listener yet, so Work still must open independently.
            assert work.requested.wait(60), "Work did not open while Home was waiting"
            assert not home.requested.is_set()
            start(home, cleanup)
            assert home.probed.wait(15), "Home did not retry a refused connection"
            assert not home.requested.is_set(), "Opened an incompatible server"
            home.ready.set()
            assert home.requested.wait(15), "Home did not recover in the same window"
            for server in servers:
                assert server.loaded.wait(40), "Dashboard did not start"
                assert server.cookie == f"workspace={server.server_port}", (
                    "Shared login cookie"
                )
            assert len(list(Path(profile).glob("dashboard-*"))) == 2
            print("PASS refused port, incompatible response, delayed Home, immediate Work and separate logins")
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)


if __name__ == "__main__":
    main()
