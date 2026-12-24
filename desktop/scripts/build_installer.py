"""Create the per-user Windows Desktop installer from a tested release build."""
import argparse
from hashlib import sha256
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]


def compiler():
    for value in (
        os.getenv("ISCC_PATH"),
        shutil.which("ISCC.exe"),
        ROOT.parent / ".local/tools/innosetup/ISCC.exe",
        Path("C:/Program Files (x86)/Inno Setup 6/ISCC.exe"),
        Path("C:/Program Files/Inno Setup 6/ISCC.exe"),
    ):
        if value and Path(value).is_file():
            return Path(value).resolve()
    raise SystemExit("Install Inno Setup 6 or set ISCC_PATH to ISCC.exe.")


def manifest(folder):
    return {file.relative_to(folder): sha256(file.read_bytes()).digest()
            for file in folder.rglob("*") if file.is_file()}


def package(bundle, output):
    if sys.platform != "win32":
        raise SystemExit("Build the Windows installer on Windows.")
    for name in ("Vela Desktop.exe", "VelaDevice/VelaDevice.exe",
                 "VelaDevice/_internal/web/dist/index.html", "README.md", "LICENSE"):
        if not (bundle / name).is_file():
            raise SystemExit("Missing " + name)
    if bundle == output or bundle in output.parents:
        raise SystemExit("Choose a separate output directory.")
    sys.path.insert(0, str(ROOT.parent))
    from vela import __version__ as version
    setup = ROOT / "scripts/devices.iss"
    common = [compiler(), "/Q", f"/DVersion={version}", f"/DBundle={bundle}"]
    # Exercise the same file list without a shortcut, uninstall entry, application
    # launch or changes to an existing installation. Compare every file.
    with tempfile.TemporaryDirectory(prefix="vela-installer-") as tmp:
        subprocess.run([*common, "/DLayoutTest", f"/DOutput={tmp}", setup], check=True)
        target = Path(tmp) / "relocated"
        subprocess.run([Path(tmp) / "vela-devices-layout-test.exe", "/VERYSILENT",
                        "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-", f"/DIR={target}"],
                       check=True, timeout=180, creationflags=subprocess.CREATE_NO_WINDOW)
        expected = manifest(bundle)
        if manifest(target) != expected:
            raise SystemExit("Installer file comparison failed.")
        print(f"PASS relocated {len(expected)} files", flush=True)
    output.mkdir(parents=True, exist_ok=True)
    subprocess.run([*common, f"/DOutput={output}", setup], check=True)
    installer = output / "Vela-Desktop-Setup.exe"
    digest = sha256(installer.read_bytes()).hexdigest()
    installer.with_suffix(".exe.sha256").write_text(f"{digest}  {installer.name}\n", encoding="ascii")
    print("Built", installer)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    package(args.bundle.resolve(), args.output.resolve())
