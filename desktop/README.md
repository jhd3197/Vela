# Vela Desktop development

For installation and daily use, see [Vela Desktop](../docs/DESKTOP.md).

Open Vela Desktop and enter a device name. **Create and open** starts a local
dashboard in its own window. Return to **Devices** and choose **New device**
to create another. No tray server, Docker, terminal or password is required
to open a device after the developer build is ready.

- **Open** brings a running dashboard forward. Closing a dashboard window
  leaves its device running while Desktop stays open.
- **Sleep** closes that device's window and stops its server. Save any edits
  first. **Wake and open** reopens the saved device.
- **Sleep all** lists running devices for confirmation when at least two
  are active. **Sleep devices** stops them together, leaving the library
  open. This does not stop a separate tray server.
- **Restart** asks before closing and reopening one running device.
  The library waits for that server to exit before starting another copy.
  If it is still stopping, keep Desktop open and use **Check again**.
- Quitting all Desktop windows stops the device servers. When you reopen
  Desktop, select the device you want to wake. Launching Desktop again while
  a device is open brings the library back.
- **Open existing server** connects to your personal tray server. Start it
  from the tray if needed. Desktop retries every two seconds. Closing this
  window leaves your tray server alone. Use `--server` to go straight there.

## Carry devices on a drive

The separate [Vela Portable preview](PORTABLE.md) keeps an unencrypted
workspace beside the launcher. Build with the same prerequisites as the
Windows device folder and add the `--portable` flag to
`scripts/build_devices.py`. Use a new destination for each build.
The smoke test moves two disposable devices and reopens their files.

## Import a starter device

[Vela Images](IMAGES.md) imports a signed classroom example into a closed
portable workspace. The device gets a fresh identity, theme and text lessons.

## Experimental encrypted containers

Build with `scripts/build_devices.py --vault` and a fresh destination for the
separate [Windows VeraCrypt preview](VAULT.md). The automated smoke check
covers the launcher and simulated view states only. Use disposable media
to check the installed provider before relying on this build.

## What a local device provides

Each device has its own Vela process, server data and WebView profile under
the current user's local Desktop app data directory. Its library name sets
the initial server name. Changes made later in Settings stay in that device.
The device tries to keep its previous port. If it is busy, the server binds
a new loopback port. Browser preferences tied to the previous origin may
then need to be set again.

Devices share your computer's OS and user permissions. They are unsuitable
for running untrusted code. Local programs can reach loopback listeners.
Use them on a trusted computer. Linux containers and bot controllers are
separate projects. The portable preview includes a self-contained runtime.

## Optional Windows setup

The unsigned preview installer is for the current Windows user. Close your
Desktop windows before running setup. Open **Vela Desktop** from
Start afterward. The setup does not register a service or change tray server
startup. It installs the application separately from your device library.
The regular unpacked build and installed Desktop share one library per
Windows user. The separate portable workspace uses its own folder. Uninstalling the preview leaves that library in place.

For a developer build, install Inno Setup 6 or set `ISCC_PATH` to its
compiler. After building and testing a portable folder, use Python 3.11+
to run `python scripts/build_installer.py target/portable target/setup`.
Choose a fresh output directory. The builder installs a test copy in temporary
storage, changes two files, then reinstalls and checks every file. It also
checks that uninstall removes the payload and preserves an unrelated file.
Test Start menu integration, Windows registration and upgrades from an
earlier release separately in a clean Windows account.

## Developer build on Windows

Use the parent Vela checkout with its `.venv` and built `web/dist` as
described in Vela's development guide. Keep the checkout in place after
compilation. With the Windows Tauri prerequisites installed, run
`cargo build` from `src-tauri` and open `target/debug/vela-desktop.exe`.
A console window should never appear. The library runs from packaged
assets. Only this window can invoke device controls.

Use `--server` to start on an existing server. Set `VELA_PORT` to override
port 7700. Opening Desktop without arguments always opens the library,
even if you set a server port.
The existing-server health check verifies compatibility only. Use a trusted
port. Sign in through Vela as usual.

## Portable Windows preview

From the desktop folder, use Vela’s build environment with
PyInstaller installed and the current dashboard already built. Run
`../.venv/Scripts/python.exe scripts/build_devices.py target/portable`
with a fresh output path. Cargo downloads the locked Rust dependencies on the first build. The builder
runs the two-device smoke test before writing **Vela Desktop.exe**.

Keep that executable and its **VelaDevice** directory together. You can move
the whole folder and launch it without the source checkouts or a system
Python. Existing devices stay under your user profile. This is an unsigned
local development build. The builder includes Vela’s optional Node runtime,
automation worker and agent browser worker when prepared in the selected
checkout. It reports absent assets. Chromium itself stays outside the package.
The smoke test opens Files in separate Chrome contexts to verify each device
keeps its own files across sleep, wake and a Desktop restart.

## Verification

Run `cargo test` inside `src-tauri`. Run `python tests/runtime_test.py`
from this desktop directory to check two real servers with disposable storage.

For a managed app recovery check, build the dashboard and prepare the browser
worker dependencies with `python scripts/setup-browser-worker.py --skip-browser`
from the Vela root. With Chrome installed and Vela's virtual environment
active, run `python tests/managed_test.py` from this desktop directory.
The test installs Fixture Notes on two temporary devices, restores one
app's database and attachment, then reopens that device on a different
port. It checks that the other device stays signed in throughout. It uses
two Chrome profiles and does not require an installed Vela Desktop.

To repeat this check inside Windows WebView2, first build the
[Windows preview](#portable-windows-preview) above. From the desktop
directory, with Vela's virtual environment active, run these commands
one at a time. Adjust the paths if you set `CARGO_TARGET_DIR` or chose
another output directory.

```powershell
cargo build --manifest-path src-tauri/Cargo.toml --locked --release --features bundled-runtime,smoke-test
python tests/managed_webview.py src-tauri/target/release/vela-desktop.exe target/portable
```

The test copies the driver and the preview's `VelaDevice` folder to a
temporary directory. It briefly moves the copied server aside and verifies
that **Try again** opens the original device once the server is back.
It checks the release link in Settings and opens
Fixture Notes in each device window without a debugging port. After
**Sleep all**, the test restores both device folders into a fresh library
on the same computer. It checks that the saved notes and attachments
reopen with new browser profiles and ports while the original folders
are offline. Only the temporary copy contains the test scripts. Keep
the smoke driver out of distributions.

After `cargo build --features smoke-test`, run `node tests/devices.cjs`
and `python tests/windows_smoke.py` from this desktop directory. The library
test uses a temporary WebView2 profile. The test executable reports the
visible library controls through its parent process pipes. Playwright
checks Files in separate Chrome contexts. Setting `VELA_TEST_SHOTS` to a
folder selects the WebView2 debugging connection for screenshots. The
regular executable excludes the test driver.
Run one instance of each smoke test at a time. Rebuild with
`cargo build` afterward to restore the normal executable.

## Optional Work window

If you already run a second personal Vela server on another local port with its
own data directory, set `VELA_WORK_PORT` and start Desktop with `--server`. The Home and
Work dashboards use separate WebView data directories keyed by role and port.
The two ports must differ. Do not reuse a port for a different installation
without first clearing its profile. Each window signs in to its own server.
Work is for an ordinary personal server, never a controller token or bot.

## Optional personal browser preview

Run cargo run -- --browse https://example.org/ to open one dedicated WebView
with its own local data directory. Repeating the command navigates that window.
This preview restricts navigation to HTTPS and blocks new windows. Use the system
browser for authentication, sensitive browsing, downloads, address inspection
or sites that require popups. Command-line URLs may appear in shell history.
Never put secrets in them. Personal browsing is independent of agent sessions.

## Try the dashboard with temporary data on Windows

For developers with the sibling Vela checkout, its Python virtual environment
and a built `web/dist`, run these commands once from this repository in
PowerShell. The regular dashboard, temporary preview and smoke test each have
their own single-instance window group. A second preview focuses the first
preview. Close previews built before this change before replacing their binary.

```powershell
Set-Location src-tauri
cargo build --features smoke-test
python ../tests/windows_smoke.py
Copy-Item target/debug/vela-desktop.exe target/debug/vela-preview.exe
cargo build
Set-Location ..
../.venv/Scripts/pythonw.exe scripts/preview.pyw
```

For repeat use, create a shortcut to that `pythonw.exe` with the absolute path
to `scripts/preview.pyw` as its quoted argument. The launcher starts a temporary
loopback server on a free port and opens a separate WebView profile. The window
title says **Vela - Temporary preview**. Choose **Close setup** to explore
without pairing a phone. Closing the window stops this server and discards
the preview data. This is a real local server with the fixture catalog. Use
disposable inputs and avoid configuring devices or installing apps in it.
