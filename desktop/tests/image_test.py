"""Use disposable keys, images and device libraries."""
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import vela_image as images


class Images(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.work = self.root / "Workspace"
        self.work.mkdir()
        (self.work / "FORMAT").write_bytes(b"vela-portable-v1\n")
        (self.root / "private.env").write_bytes(b"outside")
        self.key = images.Ed25519PrivateKey.generate()
        self.file = self.root / "Education.velaimage"
        lesson = self.root / "Lesson 1.txt"
        lesson.write_bytes("Aprende más".encode())
        images.export_image(self.file, self.key, "School", "MIT", "light", [lesson])

    def test_separate_installs_preserve_only_the_selected_text(self):
        doc = images.inspect_image(self.file, self.key.public_key())
        self.assertEqual(list(doc["files"]), ["Lesson 1.txt"])
        a, b = [images.install(self.work, doc, name) for name in ("First", "Second")]
        self.assertNotEqual(a, b)
        self.assertEqual((a / "data/shares/downloads/Lesson 1.txt").read_bytes(), "Aprende más".encode())
        self.assertEqual(json.loads((a / "data/settings.json").read_bytes()),
                         {"theme": "light", "identity": {"serverName": "First"}})
        with self.assertRaises(ValueError):
            images.install(self.work, doc, "first")
        self.assertEqual(len(list((self.work / "devices").iterdir())), 2)

    def test_trust_and_integrity(self):
        with self.assertRaises(ValueError):
            images.inspect_image(self.file, images.Ed25519PrivateKey.generate().public_key())
        self.file.write_bytes(self.file.read_bytes() + b" ")
        with self.assertRaises(ValueError):
            images.inspect_image(self.file, self.key.public_key())
        self.assertFalse((self.work / "devices").exists())

    def test_fields_and_names_are_allowlisted_even_for_a_trusted_author(self):
        doc = images.inspect_image(self.file, self.key.public_key())
        for changes in ({"permissions": ["all"]}, {"files": {"../escape.txt": ""}},
                        {"files": {"run.exe": ""}}, {"files": {"A.txt": "", "a.txt": ""}},
                        {"files": {"con.txt": ""}}, {"files": {"big.txt": "x" * (1 + images.MAX_FILE)}}):
            with self.assertRaises(ValueError):
                images.install(self.work, {**doc, **changes}, "Example")
        self.assertFalse((self.work / "devices").exists())

    def test_workspace_version_and_exclusive_lease(self):
        doc = images.inspect_image(self.file, self.key.public_key())
        with images.exclusive(self.work):
            with self.assertRaises(OSError):
                images.install(self.work, doc, "Example")
        (self.work / "FORMAT").write_bytes(b"newer")
        with self.assertRaises(ValueError):
            images.install(self.work, doc, "Example")
        self.assertFalse((self.work / "devices").exists())


if __name__ == "__main__":
    unittest.main()
