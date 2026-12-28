"""Disposable engine that installs Health exclusively through its pinned release.

    python scripts/serve-release-fixtures.py [port]

The port is an argument so two browser suites can each have their own engine on
their own disposable data directory instead of taking turns on one fixed port.
"""
import os
import sys
import tempfile
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
with tempfile.TemporaryDirectory(prefix='vela-release-browser-') as temporary:
    os.environ['VELA_DATA_DIR'] = str(Path(temporary) / 'data')
    from vela.api import create_app
    from vela.config import Config
    import uvicorn
    catalog = os.environ.get('VELA_TEST_CATALOG') or str(ROOT / 'tests/fixtures/catalog/index.json')
    config = Config(Path(temporary) / 'data', Path(temporary) / 'empty', ROOT / 'web/dist', catalog_source=catalog)
    config.ensure_dirs()
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 17715
    uvicorn.run(create_app(config), host='127.0.0.1', port=port, log_level='warning')
