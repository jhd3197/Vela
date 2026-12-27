"""Pinned catalog website listings stay separate from installable releases."""
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from vela.catalog import Catalog


SITE = {
    'id': 'torre', 'name': 'Torre', 'description': 'Play and learn chess online.',
    'url': 'https://torre.sh', 'author': 'Juan Denis', 'category': 'games',
    'color': '#264c3c',
}


class CatalogWebsiteTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.index = self.root / 'index.json'
        self.config = SimpleNamespace(data_dir=self.root / 'data', catalog_source=str(self.index), catalog_sha256=None)
        self.config.data_dir.mkdir()

    def write(self, websites):
        self.index.write_text(json.dumps({'schemaVersion': 2, 'releases': [], 'websites': websites}), encoding='utf-8')

    def test_version_two_lists_a_hosted_website_without_making_a_release(self):
        self.write([SITE])
        catalog = Catalog(self.config)
        self.assertEqual(catalog.entries, {})
        self.assertEqual(catalog.status()['websites'], [{**SITE, 'url': 'https://torre.sh/'}])
        self.assertEqual(catalog.status()['releases'], [])
        self.assertIsNone(catalog.status()['error'])

    def test_invalid_refresh_keeps_last_good_websites(self):
        self.write([SITE])
        catalog = Catalog(self.config)
        self.write([SITE, {**SITE, 'url': 'https://other.example'}])
        status = catalog.refresh()
        self.assertTrue(status['cached'])
        self.assertIn('duplicate', status['error'])
        self.assertEqual(len(status['websites']), 1)

    def test_bad_website_addresses_are_rejected(self):
        catalog = Catalog(self.config)
        for address in ('http://torre.sh', 'https://user:pass@torre.sh', 'https://torre.sh/#fragment'):
            with self.subTest(address=address):
                self.write([{**SITE, 'url': address}])
                self.assertIsNotNone(catalog.refresh()['error'])
                self.assertEqual(catalog.websites, [])


if __name__ == '__main__':
    unittest.main()
