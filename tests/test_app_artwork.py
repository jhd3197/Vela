from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase

from vela.app_artwork import MAX_BYTES, artwork, artwork_fields
from vela.errors_http import NotFound
from vela.routers.apps import router


class ArtworkTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "example"
        self.root.mkdir()
        icons = Path(__file__).resolve().parents[1] / "web" / "public" / "icons"
        self.png = (icons / "icon-192.png").read_bytes()
        self.other = (icons / "icon-512.png").read_bytes()
        self.icon = self.root / "tile.png"
        self.icon.write_bytes(self.png)

    def test_unreadable_or_outside_icons_leave_the_existing_fallback(self):
        (self.root.parent / "outside.png").write_bytes(self.png)
        for name in [None, "missing.png", "../outside.png", "tile.svg"]:
            self.assertEqual(artwork_fields("example", self.root, name), {})
        for raw in (b"<svg/>", self.png[:45], self.png + bytes(MAX_BYTES),
                    self.png[:16] + (513).to_bytes(4, "big") + self.png[20:]):
            self.icon.write_bytes(raw)
            self.assertIsNone(artwork(self.root, self.icon.name))

    def test_summary_revision_is_checked_again_when_read(self):
        manifest = SimpleNamespace(path=self.root, icon=self.icon.name)
        registry = SimpleNamespace(get=lambda _: manifest)
        other = SimpleNamespace(owns=lambda _: False)
        api = router(registry, None, None, None, None, other, other)
        get = next(route.endpoint for route in api.routes if route.path.endswith("/icon"))
        url = artwork_fields("example", self.root, self.icon.name)["iconUrl"]
        digest = url.partition("?artwork=")[2]
        response = get("example", digest)
        self.assertEqual(response.media_type, "image/png")
        self.assertEqual(response.body, self.png)
        self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")
        self.icon.write_bytes(self.other)
        with self.assertRaises(NotFound):
            get("example", digest)
        self.assertNotEqual(artwork_fields("example", self.root, self.icon.name)["iconUrl"], url)
        self.assertEqual(get("example").path, self.icon.resolve())
        self.icon.write_bytes(self.png)
        self.assertEqual(get("example", digest).body, self.png)
