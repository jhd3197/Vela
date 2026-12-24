"""Signed document-only starter images. No executable content or profile copies."""
import argparse
from contextlib import contextmanager
import getpass
import json
import os
from pathlib import Path
import re
import stat
import tempfile
import unicodedata
import uuid

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization as keys
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

MAGIC = b"VelaImage/1\n"
MAX_IMAGE = 12 * 1024 * 1024
MAX_FILE = 1024 * 1024
MAX_FILES = 64


def require(value, message):
    if not value:
        raise ValueError(message)


def ordinary(path, directory=False):
    info = path.lstat()
    valid = stat.S_ISDIR if directory else stat.S_ISREG
    require(valid(info.st_mode) and not getattr(info, "st_file_attributes", 0) & 0x400,
            "Use a regular local file or folder, without links.")


def read(path, limit):
    ordinary(path)
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    require(len(data) <= limit, f"{path.name} is too large.")
    return data


def label(value, limit=48):
    require(isinstance(value, str) and 0 < len(value) <= limit and value == value.strip()
            and value.isprintable() and unicodedata.normalize("NFC", value) == value,
            "Use a short visible name without surrounding spaces.")
    return value


def validate(doc):
    require(isinstance(doc, dict) and set(doc) == {"name", "license", "theme", "files"},
            "Unsupported image fields.")
    label(doc["name"])
    label(doc["license"], 160)
    require(doc["theme"] in ("dark", "light"), "Unsupported theme.")
    files = doc["files"]
    require(isinstance(files, dict) and 1 <= len(files) <= MAX_FILES, "Expected 1 to 64 documents.")
    seen = set()
    for name, body in files.items():
        require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 _-]{0,78}\.(txt|md)", name, re.I)
                and not re.match(r"^(con|prn|aux|nul|com\d|lpt\d) *\.", name, re.I)
                and name.casefold() not in seen, "Use unique simple .txt or .md document names.")
        seen.add(name.casefold())
        require(isinstance(body, str) and "\0" not in body and len(body.encode()) <= MAX_FILE,
                "Documents must be UTF-8 text up to 1 MiB.")
    return doc


def serialize(doc):
    return json.dumps(validate(doc), ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def export_image(output, signing_key, name, license_name, theme, documents):
    require(isinstance(signing_key, Ed25519PrivateKey), "Expected an Ed25519 signing key.")
    require(1 <= len(documents) <= MAX_FILES, "Select 1 to 64 files.")
    files = {}
    for path in documents:
        require(path.name not in files, "Duplicate document name.")
        files[path.name] = read(path, MAX_FILE).decode("utf-8")
    payload = serialize({"name": name, "license": license_name, "theme": theme, "files": files})
    require(len(payload) <= MAX_IMAGE, "Image exceeds 12 MiB.")
    signature = signing_key.sign(MAGIC + payload)
    with output.open("xb") as stream:
        stream.write(MAGIC + signature + payload)


def inspect_image(source, trusted):
    """Verify the exact signed bytes before interpreting any image fields."""
    require(isinstance(trusted, Ed25519PublicKey), "Expected a trusted Ed25519 public key.")
    data = read(source, MAX_IMAGE + len(MAGIC) + 64)
    require(data.startswith(MAGIC), "Unsupported image format.")
    offset = len(MAGIC)
    signature, payload = data[offset:offset + 64], data[offset + 64:]
    try:
        trusted.verify(signature, MAGIC + payload)
    except InvalidSignature as exc:
        raise ValueError("Signature check failed. No device was created.") from exc
    doc = json.loads(payload.decode("utf-8"))
    require(serialize(doc) == payload, "Noncanonical or duplicate fields.")
    return doc


@contextmanager
def exclusive(workspace):
    ordinary(workspace, True)
    marker = workspace / "FORMAT"
    ordinary(marker)
    with marker.open("r+b") as lease:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lease.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(lease.read(64) == b"vela-portable-v1\n", "Unsupported workspace.")
        yield


def install(workspace, doc, name):
    validate(doc)
    name = label(name)
    with exclusive(workspace):
        devices = workspace / "devices"
        devices.mkdir(exist_ok=True)
        ordinary(devices, True)
        for entry in devices.iterdir():
            if re.fullmatch("[0-9a-fA-F]{32}", entry.name):
                ordinary(entry, True)
                if (entry / "name").exists():
                    existing = read(entry / "name", 512).decode().strip()
                    require(name.casefold() != existing.casefold(), "Choose another device name.")
        target = devices / uuid.uuid4().hex
        with tempfile.TemporaryDirectory(dir=devices, prefix=".import-") as temp:
            stage = Path(temp) / "device"
            downloads = stage / "data/shares/downloads"
            downloads.mkdir(parents=True)
            (stage / "name").write_bytes(name.encode())
            settings = {"theme": doc["theme"], "identity": {"serverName": name}}
            (stage / "data/settings.json").write_bytes(json.dumps(settings).encode())
            for filename, text in doc["files"].items():
                (downloads / filename).write_bytes(text.encode())
            stage.rename(target)
        return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    keygen = commands.add_parser("keygen")
    keygen.add_argument("directory", type=Path)
    export = commands.add_parser("export")
    export.add_argument("destination", type=Path)
    export.add_argument("--key", type=Path, required=True)
    export.add_argument("--name", required=True)
    export.add_argument("--license", required=True)
    export.add_argument("--theme", default="dark", choices=["dark", "light"])
    export.add_argument("documents", type=Path, nargs="+")
    for verb in ("inspect", "import"):
        cmd = commands.add_parser(verb)
        cmd.add_argument("image", type=Path)
        cmd.add_argument("--trust", required=True, type=Path)
        if verb == "import":
            cmd.add_argument("--workspace", type=Path, required=True)
            cmd.add_argument("--name", required=True)
    args = parser.parse_args()
    if args.action == "keygen":
        key = Ed25519PrivateKey.generate()
        password = getpass.getpass("New signing key passphrase: ")
        require(len(password) >= 12 and password == getpass.getpass("Repeat passphrase: "),
                "Enter matching passphrases of at least twelve characters.")
        protected = key.private_bytes(keys.Encoding.PEM, keys.PrivateFormat.PKCS8,
                                      keys.BestAvailableEncryption(password.encode()))
        args.directory.mkdir(mode=0o700)
        (args.directory / "private.pem").write_bytes(protected)
        (args.directory / "public.pem").write_bytes(key.public_key().public_bytes(
            keys.Encoding.PEM, keys.PublicFormat.SubjectPublicKeyInfo))
    elif args.action == "export":
        key = keys.load_pem_private_key(read(args.key, 8192), getpass.getpass("Passphrase: ").encode())
        export_image(args.destination, key, args.name, args.license, args.theme, args.documents)
    else:
        doc = inspect_image(args.image, keys.load_pem_public_key(read(args.trust, 8192)))
        print(doc["name"], doc["theme"], doc["license"], sep=" · ")
        for filename, text in doc["files"].items():
            print(filename, len(text.encode()), "bytes")
        if args.action == "import" and input("Create a new device from these documents? [y/N] ").lower() == "y":
            install(args.workspace, doc, args.name)
            print("Created", args.name)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, RecursionError) as error:
        raise SystemExit(str(error)) from error
