"""A closed device can move without reinstalling its apps or reusing sessions."""

import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import test_app_contract as base  # Isolates the default ASGI app before import.
from fastapi.testclient import TestClient

from vela.api import create_app
from vela.config import load_config


def open_device(data):
    with patch.dict(os.environ, {"VELA_DATA_DIR": str(data)}):
        for name in list(os.environ):
            if name.startswith("VELA_") and name != "VELA_DATA_DIR":
                del os.environ[name]
        config = load_config()
        return TestClient(create_app(config))


def authorize(client):
    session = client.get("/api/session", headers={"X-Vela-Bootstrap": "1"})
    return {"Authorization": "Bearer " + session.json()["token"]}


class PortableWorkspaceTests(unittest.TestCase):
    def test_move_closed_device_with_sdk_storage_and_downloads(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = Path(tmp) / "Drive A" / "data"
            moved = Path(tmp) / "Viaje · B" / "data"
            shutil.copytree(base.ROOT / "tests/fixtures/chat-fixture", old / "sources/chat-fixture")
            with open_device(old) as client:
                hub = authorize(client)
                install = client.post("/api/apps/chat-fixture/install", headers=hub)
                self.assertEqual(install.status_code, 200, install.text)
                session = client.post("/api/apps/chat-fixture/session", headers=hub).json()
                app = {"Authorization": "Bearer " + session["token"]}
                store = client.put("/api/app/storage", headers=app,
                                   json={"value": {"draft": "offline"}, "revision": 0})
                self.assertEqual(store.status_code, 200, store.text)
                upload = client.post("/api/files/downloads/upload", headers=hub,
                                     params={"path": "", "name": "photo.txt"}, content=b"portable")
                self.assertEqual(upload.status_code, 200, upload.text)
                settings = client.patch("/api/settings", headers=hub,
                                        json={"identity": {"serverName": "Travel"}})
                self.assertEqual(settings.status_code, 200, settings.text)

            old.parent.rename(moved.parent)
            # Keep only the installed copy. A host catalog need not travel with it.
            (moved / "sources/chat-fixture").rename(Path(tmp) / "offline-catalog")
            with open_device(moved) as client:
                self.assertEqual(client.get("/api/app/storage", headers=app).status_code, 401)
                fresh = authorize(client)
                resumed = client.post("/api/apps/chat-fixture/session", headers=fresh).json()
                self.assertEqual(resumed["installationId"], session["installationId"])
                grant = {"Authorization": "Bearer " + resumed["token"]}
                stored = client.get("/api/app/storage", headers=grant).json()
                self.assertEqual(stored["value"], {"draft": "offline"})
                self.assertEqual(stored["revision"], 1)
                settings = client.get("/api/settings", headers=fresh).json()
                self.assertEqual(settings["identity"]["serverName"], "Travel")
                file = client.get("/api/files/downloads/download", headers=fresh,
                                  params={"path": "photo.txt"})
                self.assertEqual(file.content, b"portable")
                self.assertFalse(old.exists())
