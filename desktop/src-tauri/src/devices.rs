//! The packaged library owns device processes. No dashboard receives paths,
//! credentials, commands or another device's port.
use crate::{endpoint, open_dashboard, ready};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
const STORAGE: &str = "Could not access the local device library.";
const START: &str =
    "The device could not start. Check that its drive is available and has free space, then try again.";

fn library_url(url: &Url) -> bool {
    matches!(
        (url.scheme(), url.host_str()),
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
    ) && url.path() == "/devices.html"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
}

fn authorize(window: &WebviewWindow) -> Result<AppHandle> {
    if window.label() != "library" || !window.url().is_ok_and(|url| library_url(&url)) {
        return Err("Only the device library can do that.".into());
    }
    Ok(window.app_handle().clone())
}

pub fn show(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("library") {
        window.unminimize()?;
        window.show()?;
        return window.set_focus();
    }
    let builder = WebviewWindowBuilder::new(app, "library", WebviewUrl::App("devices.html".into()))
        .title(if cfg!(feature = "vault") {
            "Vela Vault · Devices"
        } else if cfg!(feature = "portable") {
            "Vela Portable · Devices"
        } else {
            "Vela · Devices"
        })
        .initialization_script(if cfg!(feature = "vault") {
            "window.velaVault=true;window.velaPortable=true;"
        } else if cfg!(feature = "portable") {
            "window.velaPortable = true;"
        } else {
            ""
        })
        .inner_size(960., 680.)
        .min_inner_size(410., 460.)
        .data_directory(crate::profile_root(app)?.join("library"))
        .on_navigation(library_url)
        .on_new_window(|_, _| NewWindowResponse::Deny);
    #[cfg(feature = "smoke-test")]
    let builder = if test_pipe() {
        builder
            .inner_size(410., 550.)
            .initialization_script(include_str!("../../tests/library-driver.js"))
    } else {
        builder
    };
    builder.build()?;
    Ok(())
}

// Hosted Windows can render WebView2 without exposing its debugging port.
// Only the disposable test launcher exchanges library observations and
// form/button actions over pipes inherited from its parent test process.
#[cfg(feature = "smoke-test")]
fn test_pipe() -> bool {
    !cfg!(feature = "portable")
        && std::env::args().nth(1).as_deref() == Some("--smoke-devices")
        && std::env::var("VELA_TEST_PIPE").as_deref() == Ok("1")
}

#[cfg(feature = "smoke-test")]
fn test_step(snapshot: &str) -> Result<Value> {
    const CLOSED: &str = "Library test pipe closed.";
    writeln!(std::io::stdout(), "VELA_TEST {snapshot}").map_err(|_| CLOSED)?;
    std::io::stdout().flush().map_err(|_| CLOSED)?;
    let mut line = String::new();
    std::io::stdin().read_line(&mut line).map_err(|_| CLOSED)?;
    serde_json::from_str(&line).map_err(|_| CLOSED.into())
}

fn validated(raw: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty()
        || name.chars().count() > 48
        || name
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
    {
        return Err("Use a name with 1 to 48 visible characters.".into());
    }
    Ok(name.to_owned())
}

struct Runtime {
    child: Child,
    port: u16,
}

impl Runtime {
    fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn stopping(&self) -> bool {
        self.child.stdin.is_none()
    }

    // A manual sleep must finish flushing the old process before the same
    // storage can be reopened. Retain ownership if the child is still busy.
    fn sleep(&mut self, timeout: Duration) -> Result<()> {
        drop(self.child.stdin.take());
        self.wait_for_sleep(timeout)
    }

    fn wait_for_sleep(&mut self, timeout: Duration) -> Result<()> {
        let deadline = Instant::now() + timeout;
        while self
            .child
            .try_wait()
            .map_err(|_| "Could not verify device shutdown.")?
            .is_none()
        {
            if Instant::now() >= deadline {
                return Err("This device is still stopping. Wait a moment and check again.".into());
            }
            thread::sleep(Duration::from_millis(60));
        }
        Ok(())
    }
    #[cfg(feature = "bundled-runtime")]
    fn command() -> Result<Command> {
        let executable = std::env::current_exe().map_err(|_| START)?;
        let directory = executable.parent().ok_or(START)?.join("VelaDevice");
        let server = directory.join("VelaDevice.exe");
        if !server.is_file() {
            return Err(if cfg!(feature = "portable") {
                "Vela can’t find its device server. Restore the VelaDevice folder beside the launcher, then try again. Keep your workspace intact."
            } else {
                "Vela can’t find its device server. Restore the VelaDevice folder beside Vela Desktop or reinstall Desktop, then reopen your saved device."
            }.into());
        }
        let mut command = Command::new(server);
        command.current_dir(directory);
        Ok(command)
    }

    #[cfg(not(feature = "bundled-runtime"))]
    fn command() -> Result<Command> {
        let hub = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .map_err(|_| START)?;
        let python = hub.join(if cfg!(windows) {
            ".venv/Scripts/python.exe"
        } else {
            ".venv/bin/python"
        });
        let mut command = Command::new(python);
        command
            .current_dir(&hub)
            .args(["-I", "-c", include_str!("../../scripts/device_server.py")])
            .arg(&hub);
        Ok(command)
    }

    fn start(data: &Path, name: &str) -> Result<Self> {
        let mut command = Self::command()?;
        command
            .arg(data)
            .arg(if cfg!(feature = "smoke-test") {
                "smoke"
            } else {
                "local"
            })
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(feature = "portable")]
        {
            let scratch = data.parent().ok_or(STORAGE)?.join("temp");
            crate::portable::check_child(&scratch, true).map_err(|_| STORAGE)?;
            fs::create_dir_all(&scratch).map_err(|_| STORAGE)?;
            command
                .env("TEMP", &scratch)
                .env("TMP", &scratch)
                .env("TMPDIR", &scratch);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut runtime = Self {
            child: command.spawn().map_err(|_| START)?,
            port: 0,
        };
        let output = runtime.child.stdout.take().ok_or(START)?;
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let mut line = String::new();
            if BufReader::new(output).read_line(&mut line).is_ok() {
                let _ = tx.send(line);
            }
        });
        let response = rx
            .recv_timeout(Duration::from_secs(30))
            .map_err(|_| START)?;
        if response.trim() == "missing-settings" {
            return Err(format!(
                "Vela can’t read the saved settings for “{name}”. Check the drive and try again. If files are missing or damaged, close Vela and restore a backup."
            ));
        }
        runtime.port = response
            .trim()
            .parse::<std::num::NonZeroU16>()
            .map_err(|_| START)?
            .get();
        let until = Instant::now() + Duration::from_secs(30);
        while runtime.running() && Instant::now() < until {
            if ready(&endpoint(runtime.port)) && runtime.running() {
                return Ok(runtime);
            }
            thread::sleep(Duration::from_millis(150));
        }
        Err(START.into())
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let until = Instant::now() + Duration::from_secs(12);
        while self.running() && Instant::now() < until {
            thread::sleep(Duration::from_millis(60));
        }
        if self.running() {
            let _ = self.child.kill();
        }
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct Library(Mutex<HashMap<String, Runtime>>);

// Signal every child before waiting. A busy device cannot delay its peers'
// shutdown, and the whole operation has one deadline. Keep ownership on
// timeout so a second runtime cannot open storage that is still in use.
fn sleep_all(active: &mut HashMap<String, Runtime>, timeout: Duration) -> Result<()> {
    for runtime in active.values_mut() {
        drop(runtime.child.stdin.take());
    }
    let start = Instant::now();
    for runtime in active.values_mut() {
        runtime.wait_for_sleep(timeout.saturating_sub(start.elapsed()))?;
    }
    active.clear();
    Ok(())
}

struct Device {
    id: String,
    name: Option<String>,
}

// A partial copy or a damaged name belongs to just one device. Never
// invent a new identity or write a replacement label while listing it.
fn read_name(directory: &Path) -> Option<String> {
    #[cfg(feature = "portable")]
    {
        crate::portable::check_child(directory, true).ok()?;
        crate::portable::check_child(&directory.join("name"), false).ok()?;
    }
    let path = directory.join("name");
    if !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    // At most 48 characters of up to four UTF-8 bytes each.
    let mut name = String::new();
    fs::File::open(path)
        .ok()?
        .take(193)
        .read_to_string(&mut name)
        .ok()?;
    if name.len() > 192 {
        return None;
    }
    validated(&name).ok()
}

fn records(root: &Path) -> Result<Vec<Device>> {
    fs::create_dir_all(root).map_err(|_| STORAGE)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(root).map_err(|_| STORAGE)? {
        let entry = entry.map_err(|_| STORAGE)?;
        let id = entry.file_name().to_string_lossy().into_owned();
        if !crate::storage::valid_device_id(&id)
            || !entry.file_type().map_err(|_| STORAGE)?.is_dir()
        {
            continue;
        }
        let name = read_name(&entry.path());
        entries.push(Device { id, name });
    }
    entries.sort_by_key(|d| (d.name.is_none(), d.name.as_deref().map(str::to_lowercase)));
    Ok(entries)
}

// Only a complete device is visible to records(). An interrupted write must
// never reserve the name or leave an unreadable card in the library.
fn save_new_device(root: &Path, id: &str, name: &str) -> std::io::Result<()> {
    let temp = tempfile::Builder::new()
        .prefix(".creating-")
        .tempdir_in(root)?;
    let stage = temp.path().join("device");
    fs::create_dir(&stage)?;
    fs::create_dir(stage.join("data"))?;
    let settings = json!({"identity": {"serverName": name}}).to_string();
    for (file, contents) in [
        ("name", name),
        ("data/settings.json", settings.as_str()),
        ("initialized", ""),
    ] {
        let mut output = fs::File::create_new(stage.join(file))?;
        output.write_all(contents.as_bytes())?;
        output.sync_all()?;
    }
    let target = root.join(id);
    if target.try_exists()? {
        return Err(std::io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(stage, target)
}

fn create(root: &Path, raw: &str) -> Result<Device> {
    let name = validated(raw)?;
    let folded = name.to_lowercase();
    if records(root)?
        .iter()
        .filter_map(|d| d.name.as_ref())
        .any(|existing| existing.to_lowercase() == folded)
    {
        return Err("A device already has this name.".into());
    }
    let id = Uuid::new_v4().simple().to_string();
    save_new_device(root, &id, &name).map_err(|_| {
        "Could not save the new device. Check the drive is writable and has free space, then try again."
    })?;
    Ok(Device {
        id,
        name: Some(name),
    })
}

fn find(root: &Path, id: &str) -> Result<Device> {
    records(root)?
        .into_iter()
        .find(|d| d.id == id)
        .ok_or_else(|| "Device no longer available.".into())
}

#[tauri::command]
pub async fn devices(window: WebviewWindow, action: String, value: String) -> Result<Value> {
    let app = authorize(&window)?;
    let root = crate::profile_root(&app)
        .map_err(|_| STORAGE)?
        .join("devices");
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(feature = "smoke-test")]
        if action == "test-step" && test_pipe() {
            return test_step(&value);
        }
        if action == "personal" && !cfg!(feature = "portable") {
            crate::open_home(&app).map_err(|_| "Could not open the personal server.")?;
            return Ok(Value::Null);
        }
        // Read-only estimates may involve many files. Never hold the runtime
        // mutex while measuring a device or wake it just to show its size.
        if action == "storage" {
            return crate::storage::summary(&root, &value).ok_or_else(|| {
                "Cannot read this device’s storage. Check the drive and refresh.".into()
            });
        }
        // Polled while the Resources page is in front, so it must never wait
        // for a device that is starting or stopping.
        if action == "activity" {
            return Ok(crate::activity::summary(&root));
        }
        let library = app.state::<Library>();
        let mut active = library.0.lock().map_err(|_| STORAGE)?;
        active.retain(|_, runtime| runtime.running());
        let finish = cfg!(feature = "portable") && action == "finish";
        if finish || (!cfg!(feature = "portable") && action == "sleep-all") {
            // Close dashboard views first. On timeout leave the library up
            // and let the user retry instead of killing a busy server.
            for (label, view) in app.webview_windows() {
                if label.starts_with("device-") {
                    view.destroy()
                        .map_err(|_| "Close the dashboard before trying again.")?;
                }
            }
            if sleep_all(&mut active, Duration::from_secs(20)).is_err() {
                return Err(if finish {
                    "Could not confirm shutdown. Keep the drive connected and try again."
                } else {
                    "Some devices may still be stopping. Keep Desktop open and check again."
                }
                .into());
            }
            if finish {
                app.exit(0);
            }
            return Ok(Value::Null);
        }
        #[cfg(all(windows, feature = "portable"))]
        if action == "capacity" {
            return Ok(crate::storage::capacity(&root).unwrap_or(Value::Null));
        }
        if action == "list" {
            return Ok(Value::Array(
                records(&root)?
                    .into_iter()
                    .map(|d| {
                        let runtime = active.get(&d.id);
                        json!({"name":d.name,"id":d.id,"running":runtime.is_some(),
                               "stopping":runtime.is_some_and(Runtime::stopping)})
                    })
                    .collect(),
            ));
        }
        if action == "create" {
            return Ok(Value::String(create(&root, &value)?.id));
        }
        let device = find(&root, &value)?;
        let label = format!("device-{}", device.id);
        if action == "sleep" {
            if let Some(view) = app.get_webview_window(&label) {
                view.destroy()
                    .map_err(|_| "Close the dashboard before sleeping this device.")?;
            }
            if let Some(runtime) = active.get_mut(&device.id) {
                runtime.sleep(Duration::from_secs(20))?;
                active.remove(&device.id);
            }
            return Ok(Value::Null);
        }
        if action != "open" {
            return Err("Unknown action.".into());
        }
        if active.get(&device.id).is_some_and(Runtime::stopping) {
            return Err("Wait for this device to finish stopping before opening it.".into());
        }
        let name = device
            .name
            .ok_or("Cannot read this device’s name. Check its backup.")?;
        // Validate only the selected runtime's paths. An inaccessible peer
        // cannot prevent another device opening or sleeping.
        #[cfg(feature = "portable")]
        for (child, dir) in [("data", true), ("port", false), ("active.lock", false)] {
            crate::portable::check_child(&root.join(&device.id).join(child), dir)
                .map_err(|_| STORAGE)?;
        }
        if let Some(view) = app.get_webview_window(&label) {
            if active.contains_key(&device.id) {
                view.unminimize()
                    .and_then(|_| view.set_focus())
                    .map_err(|_| "Reopen the dashboard.")?;
                return Ok(Value::Null);
            }
            view.destroy()
                .map_err(|_| "Close the old dashboard and try again.")?;
        }
        if !active.contains_key(&device.id) {
            active.insert(
                device.id.clone(),
                Runtime::start(&root.join(&device.id).join("data"), &name)?,
            );
        }
        let port = active[&device.id].port;
        open_dashboard(&app, &label, &format!("{name} · Vela"), port)
            .map_err(|_| "The device is running. Try opening its window again.")?;
        Ok(Value::Null)
    })
    .await
    .map_err(|_| "The device operation was interrupted.")?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn delayed_runtime(marker: &Path) -> Runtime {
        let child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "devices::tests::a_slow_sleep_keeps_ownership_until_exit",
            ])
            .env("VELA_DELAYED_TEST_CHILD", marker)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        Runtime { child, port: 0 }
    }

    #[test]
    fn sleep_all_signals_both_devices_and_retains_them_on_timeout() {
        let marker = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&marker).unwrap();
        let mut active = HashMap::from([
            ("Studio".into(), delayed_runtime(&marker)),
            ("Travel".into(), delayed_runtime(&marker)),
        ]);
        let result = sleep_all(&mut active, Duration::ZERO);
        let retained =
            active.len() == 2 && active.values_mut().all(|r| r.stopping() && r.running());
        fs::remove_dir(&marker).unwrap();
        assert!(result.is_err() && retained);
        sleep_all(&mut active, Duration::from_secs(10)).unwrap();
        assert!(active.is_empty());
    }

    #[test]
    fn a_slow_sleep_keeps_ownership_until_exit() {
        // Use this test executable as a disposable delayed child, without
        // relying on any platform-specific shell or an installed server.
        if let Some(marker) = std::env::var_os("VELA_DELAYED_TEST_CHILD") {
            let limit = Instant::now() + Duration::from_secs(30);
            while Path::new(&marker).exists() {
                assert!(Instant::now() < limit);
                thread::sleep(Duration::from_millis(20));
            }
            return;
        }
        let marker = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&marker).unwrap();
        let mut runtime = delayed_runtime(&marker);
        assert!(!runtime.stopping());
        let timeout = runtime.sleep(Duration::ZERO);
        let still_stopping = runtime.stopping() && runtime.running();
        fs::remove_dir(&marker).unwrap();
        assert!(timeout.is_err() && still_stopping);
        runtime.sleep(Duration::from_secs(10)).unwrap();
        assert!(runtime.child.wait().unwrap().success());
    }
    #[test]
    fn only_packaged_library_can_navigate() {
        assert!(library_url(
            &Url::parse("http://tauri.localhost/devices.html").unwrap()
        ));
        for raw in [
            "http://127.0.0.1/devices.html",
            "https://tauri.localhost:81/devices.html",
            "tauri://localhost/index.html",
            "https://example.org/devices.html",
        ] {
            assert!(!library_url(&Url::parse(raw).unwrap()));
        }
    }
    #[test]
    fn incomplete_creation_cannot_appear_or_replace_an_existing_device() {
        let root = tempfile::tempdir().unwrap();
        let pending = root.path().join(".creating-interrupted");
        fs::create_dir(&pending).unwrap();
        fs::write(pending.join("name"), "Studio").unwrap();
        assert!(records(root.path()).unwrap().is_empty());

        let device = create(root.path(), "Studio").unwrap();
        let dir = root.path().join(&device.id);
        let original = fs::read(dir.join("data/settings.json")).unwrap();
        assert!(save_new_device(root.path(), &device.id, "Other").is_err());
        assert_eq!(fs::read(dir.join("data/settings.json")).unwrap(), original);
        assert_eq!(read_name(&dir).as_deref(), Some("Studio"));
        assert_eq!(records(root.path()).unwrap().len(), 1);
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
    }

    #[test]
    fn a_new_device_has_its_identity_before_the_server_can_start() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let name = r#"Juan's "Studio" 🧭"#;
        let device = create(&root, name).unwrap();
        let directory = root.join(device.id);
        let settings = fs::read(directory.join("data/settings.json"));
        let initialized = directory.join("initialized").is_file();
        let saved_name = read_name(&directory);
        fs::remove_dir_all(root).unwrap();
        assert_eq!(saved_name.as_deref(), Some(name));
        assert_eq!(
            serde_json::from_slice::<Value>(&settings.unwrap()).unwrap(),
            json!({"identity": {"serverName": name}})
        );
        assert!(initialized);
    }

    #[test]
    fn persistent_devices_have_generated_ids_and_unique_names() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let a = create(&root, "  Work  ").unwrap();
        assert!(create(&root, "work").is_err());
        assert!(create(&root, "   ").is_err());
        assert!(create(&root, "x\ny").is_err());
        assert!(create(&root, &"a".repeat(49)).is_err());
        let b = create(&root, "../Travel 🧭").unwrap();
        assert_ne!(a.id, b.id);
        assert_eq!(find(&root, &a.id).unwrap().name.as_deref(), Some("Work"));
        assert_eq!(
            find(&root, &b.id).unwrap().name.as_deref(),
            Some("../Travel 🧭")
        );
        assert!(find(&root, "../Travel 🧭").is_err());
        assert_eq!(records(&root).unwrap().len(), 2);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn unreadable_names_are_isolated_and_never_replaced() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let a = create(&root, "Travel").unwrap();
        let b = create(&root, "Studio").unwrap();
        let file = root.join(&a.id).join("name");
        for bad in [vec![0xff], b"x\ny".to_vec(), vec![b' '; 1024], Vec::new()] {
            fs::write(&file, &bad).unwrap();
            assert!(find(&root, &a.id).unwrap().name.is_none());
            assert_eq!(find(&root, &b.id).unwrap().name.as_deref(), Some("Studio"));
            assert!(create(&root, "studio").is_err());
            assert_eq!(fs::read(&file).unwrap(), bad);
        }
        fs::remove_file(&file).unwrap();
        assert!(find(&root, &a.id).unwrap().name.is_none());
        assert_eq!(records(&root).unwrap().len(), 2);
        let restored = "🧭".repeat(48);
        fs::write(&file, &restored).unwrap();
        assert_eq!(find(&root, &a.id).unwrap().name, Some(restored));
        fs::remove_dir_all(root).unwrap();
    }
}
