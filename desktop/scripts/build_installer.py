"""Create the per-user Windows Desktop installer from a tested release build."""
import argparse
from hashlib import sha256
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time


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


def check_layout(bundle, folder):
    """Exercise only the unregistered LayoutTest installer in a fresh directory."""
    expected = manifest(bundle)
    metadata = {Path("unins000.exe"), Path("unins000.dat")}
    marker = Path("keep-my-file.txt")
    if (metadata | {marker}) & expected.keys():
        raise SystemExit("Bundle contains a reserved installer test filename.")
    target = folder / "Vela Desktop"
    if target.exists():
        raise SystemExit("Installer test needs an empty destination.")
    silent = ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]
    setup = folder / "vela-devices-layout-test.exe"
    install = [setup, *silent, "/SP-", f"/DIR={target}"]
    for stage in ("first install", "reinstall"):
        subprocess.run(install, check=True, timeout=180, creationflags=subprocess.CREATE_NO_WINDOW)
        actual = manifest(target)
        if not metadata <= actual.keys():
            raise SystemExit("Missing test uninstall files.")
        for path in metadata:
            del actual[path]
        if actual != expected:
            raise SystemExit(f"Installer file comparison failed after {stage}.")
        if stage == "first install":
            # Force the second install to replace stale payloads but keep
            # a file the installer never owned.
            (target / "README.md").write_bytes(b"old instructions")
            (target / "VelaDevice/_internal/web/dist/index.html").write_bytes(b"old dashboard")
            (target / marker).write_bytes(b"keep")
            expected[marker] = sha256(b"keep").digest()
    uninstall = target / "unins000.exe"
    subprocess.run([uninstall, *silent], check=True, timeout=180,
                   creationflags=subprocess.CREATE_NO_WINDOW)
    # Inno's temporary cleanup helper can outlive the original uninstaller.
    for _ in range(100):
        if not uninstall.exists():
            break
        time.sleep(0.1)
    if manifest(target) != {marker: expected[marker]}:
        raise SystemExit("Test uninstall left payload files or changed an unrelated file.")
    print(f"PASS install, repair and uninstall of {len(expected) - 1} files", flush=True)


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
    # Keep all three steps separate from the real application's identity,
    # shortcuts, uninstall registration and device storage.
    with tempfile.TemporaryDirectory(prefix="vela-installer-") as tmp:
        subprocess.run([*common, "/DLayoutTest", f"/DOutput={tmp}", setup], check=True)
        check_layout(bundle, Path(tmp))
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
