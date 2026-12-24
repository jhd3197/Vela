//! Windows VeraCrypt host. The password goes only to VeraCrypt's own window.
//! The launcher stays outside the mount. A separate process owns the WebViews
//! and servers so that exiting releases their handles before unmount.
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::Write,
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    thread,
    time::Duration,
};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
type Result<T> = std::result::Result<T, &'static str>;
const PROVIDER: &str = "Install VeraCrypt for Windows in Program Files, then try again.";
const UNKNOWN: &str =
    "Vela could not verify the drive. Check the mount in VeraCrypt before removing this drive.";
const BUSY: &str =
    "The volume is still mounted. Close files and Explorer windows, then retry locking.";
const INVALID: &str = "This volume has no supported Vela workspace. Your files were left in place.";
const CONTAINER: &str = "Personal.vela";

#[link(name = "kernel32")]
extern "system" {
    fn DeviceIoControl(
        h: *mut std::ffi::c_void,
        code: u32,
        input: *const u8,
        ilen: u32,
        output: *mut u8,
        olen: u32,
        bytes: *mut u32,
        overlap: *mut std::ffi::c_void,
    ) -> i32;
    fn GetLogicalDrives() -> u32;
    fn QueryDosDeviceW(name: *const u16, buf: *mut u16, size: u32) -> u32;
    fn GetDiskFreeSpaceExW(
        root: *const u16,
        available: *mut u64,
        total: *mut u64,
        free: *mut u64,
    ) -> i32;
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain([0]).collect()
}

pub fn capacity(root: &Path) -> Option<Value> {
    let (mut available, mut total) = (0, 0);
    // Path lives through the synchronous call and both output pointers are writable.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide(root).as_ptr(),
            &mut available,
            &mut total,
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then(|| json!({"available":available,"total":total}))
}

// Read-only TC_IOCTL_GET_MOUNTED_VOLUMES, packed MOUNT_LIST_STRUCT.
// https://github.com/veracrypt/VeraCrypt/blob/master/src/Common/Apidrvr.h
// Use only the bitmask and paths. Refuse unknown layouts.
const SIZE: usize = 4 + 26 * (260 * 2 + 33 * 2 + 32 * 2 + 8 + 4 + 4 + 4);
fn letter(i: usize) -> char {
    (b'A' + i as u8) as char
}
fn parse(data: &[u8]) -> Result<Vec<(char, PathBuf)>> {
    if data.len() != SIZE {
        return Err(UNKNOWN);
    }
    let mask = u32::from_le_bytes(data[..4].try_into().unwrap());
    let mut mounts = vec![];
    for i in 0..26 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let start = 4 + i * 520;
        let units: Vec<_> = data[start..start + 520]
            .chunks_exact(2)
            .map(|p| u16::from_le_bytes([p[0], p[1]]))
            .take_while(|n| *n != 0)
            .collect();
        let raw = String::from_utf16(&units).map_err(|_| UNKNOWN)?;
        let normalized = raw
            .strip_prefix(r"\??\")
            .or_else(|| raw.strip_prefix(r"\\?\"))
            .unwrap_or(&raw);
        mounts.push((letter(i), PathBuf::from(normalized)));
    }
    Ok(mounts)
}
fn mounts() -> Result<Vec<(char, PathBuf)>> {
    let driver = File::options()
        .access_mode(0)
        .share_mode(3)
        .open(r"\\.\VeraCrypt")
        .map_err(|_| PROVIDER)?;
    let mut data = vec![0u8; SIZE];
    let mut count = 0;
    // Driver handle and output buffer remain live until synchronous IO completes.
    let ok = unsafe {
        DeviceIoControl(
            driver.as_raw_handle(),
            0x00222018,
            std::ptr::null(),
            0,
            data.as_mut_ptr(),
            SIZE as u32,
            &mut count,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 || count as usize != SIZE {
        return Err(UNKNOWN);
    }
    parse(&data)
}

fn target(drive: char) -> Option<String> {
    let name = [drive as u16, 58, 0];
    let mut buf = [0u16; 1024];
    let n = unsafe { QueryDosDeviceW(name.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) };
    if n == 0 {
        return None;
    }
    let end = buf.iter().position(|c| *c == 0)?;
    String::from_utf16(&buf[..end]).ok()
}
fn drive_root(drive: char) -> PathBuf {
    PathBuf::from(format!("{}:\\", drive))
}
fn same(a: &Path, b: &Path) -> bool {
    a.as_os_str().eq_ignore_ascii_case(b.as_os_str())
}
fn matching(m: &[(char, PathBuf)], drive: char, path: &Path) -> bool {
    m.iter().any(|(d, p)| *d == drive && same(p, path))
}
fn verified(drive: char, path: &Path) -> Result<()> {
    if !drive.is_ascii_uppercase()
        || !matching(&mounts()?, drive, path)
        || target(drive).as_deref() != Some(&format!(r"\Device\VeraCryptVolume{}", drive))
    {
        return Err(UNKNOWN);
    }
    Ok(())
}
fn unused() -> Result<char> {
    let mask = unsafe { GetLogicalDrives() };
    if mask == 0 {
        return Err(UNKNOWN);
    }
    (3..26)
        .rev()
        .find(|i| mask & (1 << i) == 0 && target(letter(*i)).is_none())
        .map(letter)
        .ok_or("No free drive letter.")
}
fn folder() -> Result<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_owned))
        .ok_or(UNKNOWN)
}
fn container() -> Result<PathBuf> {
    let file = folder()?.join(CONTAINER);
    crate::portable::check_child(&file, false).map_err(|_| UNKNOWN)?;
    Ok(file)
}
fn provider(wizard: bool) -> Result<Command> {
    let dir = Path::new(r"C:\Program Files\VeraCrypt");
    let exe = dir.join(if wizard {
        "VeraCrypt Format.exe"
    } else {
        "VeraCrypt.exe"
    });
    if !exe.is_file() {
        return Err(PROVIDER);
    }
    let mut command = Command::new(exe);
    command.current_dir(dir);
    Ok(command)
}
fn unlock_command(c: &mut Command, file: &Path, drive: char) {
    c.arg("/v")
        .arg(file)
        .arg("/l")
        .arg(drive.to_string())
        .args(["/q", "/h", "n", "/c", "n"]);
}
fn lock_command(c: &mut Command, drive: char) {
    c.args(["/q", "/s", "/u"]).arg(drive.to_string());
}
fn initialize(volume: &Path, allow_new: bool) -> Result<()> {
    let root = volume.join("Workspace");
    crate::portable::check_child(&root, true).map_err(|_| INVALID)?;
    if root.try_exists().map_err(|_| INVALID)? {
        return crate::portable::validate(&root).map_err(|_| INVALID);
    }
    if !allow_new {
        return Err(INVALID);
    }
    for entry in fs::read_dir(volume).map_err(|_| INVALID)? {
        let name = entry.map_err(|_| INVALID)?.file_name();
        if name != "System Volume Information" && name != "$RECYCLE.BIN" {
            return Err(INVALID);
        }
    }
    fs::create_dir(&root).map_err(|_| INVALID)?;
    let mut marker = File::create_new(root.join("FORMAT")).map_err(|_| INVALID)?;
    marker
        .write_all(crate::portable::FORMAT.as_bytes())
        .and_then(|_| marker.sync_all())
        .map_err(|_| INVALID)
}

#[derive(Default)]
struct State {
    owned: Option<char>,
    fresh: bool,
}
impl State {
    fn lock(&mut self, file: &Path) -> Result<()> {
        let drive = self.owned.ok_or(UNKNOWN)?;
        if !matching(&mounts()?, drive, file) && target(drive).is_none() {
            self.owned = None;
            return Ok(());
        }
        verified(drive, file)?;
        let mut c = provider(false)?;
        lock_command(&mut c, drive);
        let status = c.status().map_err(|_| BUSY)?;
        if !status.success() || matching(&mounts()?, drive, file) || target(drive).is_some() {
            return Err(BUSY);
        }
        self.owned = None;
        Ok(())
    }
    fn run(&mut self, window: &WebviewWindow, file: &Path, initialize_blank: bool) -> Result<()> {
        let drive = unused()?;
        if mounts()?.iter().any(|(d, p)| *d == drive || same(p, file)) {
            return Err("This volume is already mounted. Close it in VeraCrypt first.");
        }
        let mut c = provider(false)?;
        unlock_command(&mut c, file, drive);
        let status = c.status().map_err(|_| UNKNOWN)?;
        if !status.success() {
            return Err("Unlock canceled or unsuccessful. Check VeraCrypt before trying again.");
        }
        verified(drive, file)?;
        self.owned = Some(drive);
        let result = (|| {
            initialize(&drive_root(drive), initialize_blank)?;
            self.fresh = false;
            verified(drive, file)?;
            let mut child = Command::new(std::env::current_exe().map_err(|_| UNKNOWN)?)
                .arg("--mounted")
                .arg(drive.to_string())
                .spawn()
                .map_err(|_| "Could not open Devices.")?;
            let _ = window.hide();
            let status = child.wait().map_err(|_| UNKNOWN)?;
            let _ = window.show();
            let _ = window.set_focus();
            if !status.success() {
                return Err("Devices closed unexpectedly. Check your workspace before continuing.");
            }
            Ok(())
        })();
        // WebView2 can hold profile files briefly after the child exits.
        thread::sleep(Duration::from_secs(2));
        self.lock(file)?;
        result
    }
}
fn local(url: &tauri::Url) -> bool {
    matches!(
        (url.scheme(), url.host_str()),
        ("http" | "https", Some("tauri.localhost")) | ("tauri", Some("localhost"))
    ) && url.path() == "/vault.html"
        && url.port().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
}
#[tauri::command]
async fn vault(window: WebviewWindow, action: String) -> std::result::Result<Value, String> {
    if window.label() != "vault" || !window.url().is_ok_and(|u| local(&u)) {
        return Err("Only the Vault window can do that.".into());
    }
    tauri::async_runtime::spawn_blocking(move || -> Result<Value> {
        let state = window.state::<Mutex<State>>();
        let mut state = state.try_lock().map_err(|_| BUSY)?;
        let file = container()?;
        let mut message = None;
        let mut locked = false;
        match action.as_str() {
            "status" => {}
            "lock" if state.owned.is_some() => {
                message = state.lock(&file).err();
                locked = message.is_none()
            }
            "create" if state.owned.is_none() && !file.exists() => {
                let ok = provider(true)?.status().map_err(|_| PROVIDER)?;
                state.fresh = ok.success() && file.is_file();
                if !state.fresh {
                    message =
                        Some("No new Personal.vela was found. Use the exact name and folder shown.")
                }
            }
            "unlock" | "initialize" if state.owned.is_none() && file.is_file() => {
                let allow = action == "initialize";
                message = state.run(&window, &file, allow).err();
                locked = message.is_none()
            }
            _ => return Err("Check the container and reopen the launcher."),
        }
        Ok(
            json!({"provider":provider(false).is_ok(),"exists":file.is_file(),
            "path":file.to_string_lossy(),"size":file.metadata().ok().map(|m|m.len()),
            "retry":state.owned.is_some(),"fresh":state.fresh,"message":message,"locked":locked}),
        )
    })
    .await
    .map_err(|_| UNKNOWN.to_owned())?
    .map_err(String::from)
}
pub fn mounted() -> Result<PathBuf> {
    let arg = std::env::args().nth(2).ok_or(UNKNOWN)?;
    let drive = arg.parse::<char>().map_err(|_| UNKNOWN)?;
    verified(drive, &container()?)?;
    Ok(drive_root(drive).join("Workspace"))
}
pub fn launch(mut context: tauri::Context<tauri::Wry>) {
    context.config_mut().identifier.push_str(".lock");
    tauri::Builder::default()
        .manage(Mutex::new(State::default()))
        .invoke_handler(tauri::generate_handler![vault])
        .setup(|app| {
            let profile = if cfg!(feature = "smoke-test") {
                PathBuf::from(std::env::var_os("VELA_SMOKE_ROOT").expect("test root"))
            } else {
                app.path().app_local_data_dir()?
            }
            .join("gate");
            fs::create_dir_all(&profile)?;
            let w = WebviewWindowBuilder::new(app, "vault", WebviewUrl::App("vault.html".into()))
                .title("Vela Vault")
                .inner_size(640., 570.)
                .min_inner_size(410., 450.)
                .data_directory(profile)
                .on_navigation(local)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build()?;
            let handle = app.handle().clone();
            w.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let state = handle.state::<Mutex<State>>();
                    if !state.try_lock().is_ok_and(|s| s.owned.is_none()) {
                        api.prevent_close();
                    }
                }
            });
            Ok(())
        })
        .run(context)
        .expect("Vela Vault failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn verify_exact_volume_and_drive() {
        let path = Path::new(r"D:\Travel kit\Personal.vela");
        let mut data = vec![0; SIZE];
        data[3] = 2;
        let start = 4 + 25 * 520;
        for (i, v) in r"\??\D:\Travel kit\Personal.vela"
            .encode_utf16()
            .enumerate()
        {
            data[start + i * 2..start + i * 2 + 2].copy_from_slice(&v.to_le_bytes());
        }
        let m = parse(&data).unwrap();
        assert!(matching(&m, 'Z', path));
        assert!(!matching(&m, 'Y', path));
        assert!(!matching(&m, 'Z', Path::new(r"D:\Different\Personal.vela")));
        assert!(parse(&data[..SIZE - 1]).is_err());
    }
    #[test]
    fn credentials_never_travel_in_arguments() {
        let mut c = Command::new("fixture");
        unlock_command(&mut c, Path::new("My travel.vela"), 'W');
        assert_eq!(
            c.get_args().collect::<Vec<_>>(),
            [
                "/v",
                "My travel.vela",
                "/l",
                "W",
                "/q",
                "/h",
                "n",
                "/c",
                "n"
            ]
        );
        let mut c = Command::new("fixture");
        lock_command(&mut c, 'W');
        assert_eq!(c.get_args().collect::<Vec<_>>(), ["/q", "/s", "/u", "W"]);
    }
    #[test]
    fn initialization_is_explicit_and_never_overwrites() {
        let tmp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&tmp).unwrap();
        assert!(initialize(&tmp, false).is_err());
        let note = tmp.join("notes.txt");
        fs::write(&note, "keep").unwrap();
        assert!(initialize(&tmp, true).is_err());
        assert_eq!(fs::read_to_string(&note).unwrap(), "keep");
        fs::remove_file(note).unwrap();
        initialize(&tmp, true).unwrap();
        initialize(&tmp, false).unwrap();
        fs::write(tmp.join("Workspace/FORMAT"), "future").unwrap();
        assert!(initialize(&tmp, true).is_err());
        fs::remove_dir_all(tmp).unwrap();
    }
}
