"""Validate small, local PNG icons before the dashboard refers to them."""

from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from pathlib import Path

from PIL import Image

MAX_BYTES = 256 * 1024
MAX_EDGE = 512


@lru_cache(maxsize=32)
def _checked(data: bytes) -> str | None:
    if not data.startswith(b"\x89PNG\r\n\x1a\n") or len(data) < 33:
        return None
    # Bound the raster before opening the decoder or inflating any IDAT data.
    if any(not 1 <= int.from_bytes(data[i:i+4], "big") <= MAX_EDGE for i in (16, 20)):
        return None
    try:
        with Image.open(BytesIO(data), formats=["PNG"]) as image:
            if image.is_animated or max(image.size) > MAX_EDGE:
                return None
            image.verify()
        with Image.open(BytesIO(data), formats=["PNG"]) as image:
            image.load()
    except (OSError, ValueError, SyntaxError, EOFError, Image.DecompressionBombError):
        return None
    return sha256(data).hexdigest()


def artwork(root: Path, icon: str | None) -> tuple[str, bytes] | None:
    if not icon or not icon.lower().endswith(".png"):
        return None
    try:
        base = root.resolve(strict=True)
        file = (base / icon).resolve(strict=True)
        if not file.is_relative_to(base) or not file.is_file():
            return None
        with file.open("rb") as stream:
            data = stream.read(MAX_BYTES + 1)
    except (OSError, RuntimeError, ValueError):
        return None
    if len(data) <= MAX_BYTES and (digest := _checked(data)):
        return digest, data
    return None


def artwork_fields(app_id: str, root: Path, icon: str | None) -> dict[str, str]:
    checked = artwork(root, icon)
    if checked is None:
        return {}
    return {"iconUrl": f"/api/apps/{app_id}/icon?artwork={checked[0]}"}
