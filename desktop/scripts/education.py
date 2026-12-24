"""Produce a signed, redistributable example using a one-time signing key."""
from pathlib import Path
import argparse
from cryptography.hazmat.primitives import serialization as keys

from vela_image import Ed25519PrivateKey, export_image, inspect_image


def create(output):
    documents = Path(__file__).resolve().parents[1] / "examples" / "education"
    lessons = sorted(documents.glob("*.txt"))
    output.mkdir(parents=True)
    key = Ed25519PrivateKey.generate()
    public = key.public_key()
    (output / "public.pem").write_bytes(public.public_bytes(
        keys.Encoding.PEM, keys.PublicFormat.SubjectPublicKeyInfo))
    target = output / "Education.velaimage"
    export_image(target, key, "Offline classroom", "MIT", "light", lessons)
    inspect_image(target, public)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    create(parser.parse_args().destination)
