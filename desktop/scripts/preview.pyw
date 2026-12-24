"""Run the actual dashboard with a disposable local server and WebView profile."""
import ctypes
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time

DESKTOP = Path(__file__).resolve().parents[1]
HUB = DESKTOP.parent
WINDOW = DESKTOP / "src-tauri/target/debug/vela-preview.exe"


def preview(folder):
    if not WINDOW.is_file() or not (HUB / "web/dist/index.html").is_file():
        raise RuntimeError("Build the preview executable and Vela dashboard first.")
    for name in list(os.environ):
        if name.startswith("VELA_") or name == "WEBVIEW2_USER_DATA_FOLDER":
            del os.environ[name]
    sys.path.insert(0, str(HUB))
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        os.environ.update(
            VELA_PORT=str(port),
            VELA_DATA_DIR=str(folder / "server"),
            VELA_CATALOG=str(HUB / "tests/fixtures/catalog/index.json"),
            VELA_SMOKE_ROOT=str(folder / "webview"),
        )
        import uvicorn
        from vela.api import app

        server = uvicorn.Server(uvicorn.Config(
            app, host="127.0.0.1", port=port, proxy_headers=False,
            timeout_graceful_shutdown=5, use_colors=False,
        ))
        worker = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        worker.start()
        try:
            deadline = time.monotonic() + 30
            while not server.started:
                if not worker.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError("The temporary Vela server could not start.")
                time.sleep(0.1)
            subprocess.run([str(WINDOW)], check=True, creationflags=subprocess.CREATE_NO_WINDOW)
        finally:
            server.should_exit = True
            worker.join(timeout=15)


if __name__ == "__main__":
    try:
        with tempfile.TemporaryDirectory(prefix="vela-preview-", ignore_cleanup_errors=True) as tmp:
            with (Path(tmp) / "preview.log").open("w", encoding="utf-8") as log:
                sys.stdout = sys.stderr = log  # pythonw has no console streams.
                preview(Path(tmp))
    except Exception as error:
        ctypes.windll.user32.MessageBoxW(None, str(error), "Vela preview", 0x10)
