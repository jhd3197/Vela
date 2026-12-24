//! Storage estimates for the packaged library. Return only totals, never
//! local paths, filenames or file contents.
use serde_json::{json, Value};
use std::{
    fs,
    path::Path,
    time::{Duration, Instant},
};

pub fn valid_device_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true; // Includes directory junctions and cloud placeholders.
        }
    }
    meta.is_symlink()
}

struct Estimate {
    bytes: u64,
    partial: bool,
    remaining: usize,
    deadline: Instant,
}

impl Estimate {
    fn visit(&mut self, path: &Path, depth: usize) {
        let Ok(entries) = fs::read_dir(path) else {
            self.partial = true;
            return;
        };
        for entry in entries {
            if self.remaining == 0 || Instant::now() >= self.deadline {
                self.partial = true;
                break;
            }
            self.remaining -= 1;
            let Ok(entry) = entry else {
                self.partial = true;
                continue;
            };
            // DirEntry::metadata does not follow symbolic links.
            let Ok(meta) = entry.metadata() else {
                self.partial = true;
                continue;
            };
            if linked(&meta) {
                self.partial = true;
            } else if meta.is_file() {
                self.bytes = self.bytes.saturating_add(meta.len());
            } else if meta.is_dir() && depth < 48 {
                self.visit(&entry.path(), depth + 1);
            } else {
                self.partial = true;
            }
        }
    }
}

fn folder(path: &Path, limit: usize) -> Value {
    let mut estimate = Estimate {
        bytes: 0,
        partial: false,
        remaining: limit,
        deadline: Instant::now() + Duration::from_secs(3),
    };
    match path.symlink_metadata() {
        Ok(meta) if meta.is_dir() && !linked(&meta) => estimate.visit(path, 0),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Value::Null,
        _ => estimate.partial = true,
    }
    json!({"bytes":estimate.bytes, "partial":estimate.partial})
}

pub fn summary(devices: &Path, id: &str) -> Option<Value> {
    if !valid_device_id(id) {
        return None;
    }
    let device = devices.join(id);
    for path in [devices, &device] {
        let meta = path.symlink_metadata().ok()?;
        if !meta.is_dir() || linked(&meta) {
            return None;
        }
    }
    let profile = devices.parent()?.join(format!("dashboard-device-{id}"));
    let data = folder(&device, 50_000);
    if data.is_null() {
        return None;
    }
    #[cfg(windows)]
    let drive = capacity(&device);
    #[cfg(not(windows))]
    let drive = Value::Null;
    Some(json!({"device":data, "profile":folder(&profile, 50_000), "drive":drive}))
}

// Query the workspace volume. For a vault the launcher and the mounted
// devices can be on different volumes with different space limits.
#[cfg(windows)]
pub fn capacity(root: &Path) -> Option<serde_json::Value> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            root: *const u16,
            available: *mut u64,
            total: *mut u64,
            free: *mut u64,
        ) -> i32;
    }
    let path: Vec<u16> = root.as_os_str().encode_wide().chain([0]).collect();
    let (mut available, mut total) = (0, 0);
    // The NUL-terminated path and both writable outputs live through this call.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            path.as_ptr(),
            &mut available,
            &mut total,
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then(|| serde_json::json!({"available":available,"total":total}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn estimates_only_the_selected_device_and_profile() {
        let home = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let devices = home.join("devices");
        let id = uuid::Uuid::new_v4().simple().to_string();
        let selected = devices.join(&id);
        let profile = home.join(format!("dashboard-device-{id}"));
        assert!(summary(&devices, &id).is_none());
        assert!(!home.exists());
        fs::create_dir_all(selected.join("data")).unwrap();
        fs::write(selected.join("name"), b"Work").unwrap();
        fs::write(selected.join("data/notes"), b"notes").unwrap();
        let other = devices.join("a".repeat(32));
        fs::create_dir(&other).unwrap();
        fs::write(other.join("private"), [1; 1024]).unwrap();
        assert!(summary(&devices, "..").is_none());
        assert!(summary(&devices, &format!("{id}/data")).is_none());
        let first = summary(&devices, &id).unwrap();
        assert_eq!(first["device"], json!({"bytes":9,"partial":false}));
        assert!(first["profile"].is_null());
        assert!(!profile.exists());
        fs::create_dir(&profile).unwrap();
        fs::write(profile.join("state"), [2; 31]).unwrap();
        let second = summary(&devices, &id).unwrap();
        assert_eq!(second["device"], first["device"]);
        assert_eq!(second["profile"], json!({"bytes":31,"partial":false}));
        assert_eq!(folder(&selected, 0), json!({"bytes":0,"partial":true}));
        assert!(!second.to_string().contains(&id));
        fs::remove_dir_all(home).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn linked_folders_are_excluded() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        fs::write(root.join("file"), b"abc").unwrap();
        std::os::unix::fs::symlink(&root, root.join("cycle")).unwrap();
        assert_eq!(folder(&root, 50), json!({"bytes":3,"partial":true}));
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn capacity_needs_an_existing_workspace_path() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        assert!(capacity(&root).is_none());
        fs::create_dir(&root).unwrap();
        let info = capacity(&root).unwrap();
        let total = info["total"].as_u64().unwrap();
        assert!(total > 0 && info["available"].as_u64().unwrap() <= total);
        fs::remove_dir(root).unwrap();
    }
}
