"""Build and exercise Vela Desktop for Windows in a new folder."""
import argparse
import os
import runpy
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def build(hub, destination, portable=False, vault=False):
    if sys.platform != "win32":
        raise SystemExit("This preview builder currently targets Windows.")
    if not (hub / "web/dist/index.html").is_file():
        raise SystemExit("Build Vela's dashboard in the selected checkout first.")
    sys.path.insert(0, str(hub))
    # Share the server builder's router list, runtime detection and notices.
    server = runpy.run_path(str(hub / "scripts/build-server.py"))
    automation, automation_notes = server["automation_assets"]()
    browser, browser_notes = server["browser_assets"]()
    for note in automation_notes + browser_notes:
        print("Optional runtime unavailable:", note)

    destination.mkdir(parents=True, exist_ok=False)
    if vault:
        shutil.copy2(ROOT / "VAULT.md", destination / "VAULT.md")
    elif portable:
        workspace = destination / "Workspace"
        workspace.mkdir()
        (workspace / "FORMAT").write_bytes(b"vela-portable-v1\n")
        shutil.copy2(ROOT / "PORTABLE.md", destination / "PORTABLE.md")
    tauri = ROOT / "src-tauri"
    with tempfile.TemporaryDirectory(prefix="vela-device-build-") as tmp:
        # One runtime is shared by all devices. Each process owns only its
        # data directory and its pipe to Desktop. Keep console streams for
        # that pipe. The Windows GUI hides the process at launch.
        subprocess.run([
            sys.executable, "-m", "PyInstaller", "--onedir", "--name", "VelaDevice",
            "--paths", str(hub), "--distpath", str(destination),
            "--specpath", tmp, "--workpath", str(Path(tmp) / "work"),
            "--collect-submodules", "uvicorn", "--hidden-import", "psutil",
            "--collect-data", "tzdata",
            *server["router_imports"](), *automation, *browser,
            "--add-data", f"{hub / 'web/dist'}:web/dist",
            "--add-data", f"{hub / 'vela/assets'}:vela/assets",
            "--add-data", f"{hub / 'tests/fixtures/catalog/index.json'}:tests/fixtures/catalog",
            str(ROOT / "scripts/device_server.py"),
        ], cwd=hub, check=True)
    server["browser_notices"](destination / "VelaDevice")
    shutil.copy2(hub / "LICENSE", destination / "VelaDevice/LICENSE")
    shutil.copy2(ROOT / "LICENSE", destination / "LICENSE")
    shutil.copy2(hub / "docs/DESKTOP.md", destination / "README.md")

    def compile_shell(features, name):
        subprocess.run(["cargo", "build", "--locked", "--release", "--features", features],
                       cwd=tauri, check=True)
        target = destination / name
        shutil.copy2(Path(os.environ.get("CARGO_TARGET_DIR", tauri / "target")) / "release/vela-desktop.exe", target)
        return target

    feature = "vault" if vault else "portable" if portable else "bundled-runtime"
    launcher = "Vela Vault.exe" if vault else "Vela.exe" if portable else "Vela Desktop.exe"
    # Exercise the packaged path before writing the regular user-facing exe.
    smoke = compile_shell(feature + ",smoke-test", "test-devices.exe")
    try:
        if not portable and not vault:
            subprocess.run([sys.executable, str(ROOT / "tests/windows_smoke.py"), str(smoke)],
                           cwd=ROOT, check=True)
        subprocess.run(["node", str(ROOT / ("tests/vault.cjs" if vault else "tests/devices.cjs"))],
                       cwd=ROOT, check=True,
                       env=dict(os.environ, VELA_DEVICE_TEST_EXE=str(smoke),
                                VELA_PORTABLE_TEST="1" if portable else "0"))
    finally:
        smoke.unlink()
    compile_shell(feature, launcher)
    print("Built", destination / launcher)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--hub", type=Path, default=ROOT.parent)
    variants = parser.add_mutually_exclusive_group()
    variants.add_argument("--vault", action="store_true", help="Build the Windows VeraCrypt launcher")
    variants.add_argument("--portable", action="store_true",
                        help="Keep devices in a new unencrypted Workspace beside Vela.exe")
    args = parser.parse_args()
    build(args.hub.resolve(), args.destination.resolve(), args.portable, args.vault)
