//! Only the portable build uses this layout. Never fall back to installed data.
use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
};

pub(crate) const FORMAT: &str = "vela-portable-v1\n";
pub struct Workspace {
    root: PathBuf,
    _lease: File,
}

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "Invalid portable workspace")
}

fn check(path: &Path, directory: bool) -> io::Result<()> {
    let meta = path.symlink_metadata()?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(invalid());
        }
    }
    if (directory && !meta.is_dir()) || (!directory && !meta.is_file()) {
        return Err(invalid());
    }
    Ok(())
}

pub(crate) fn validate(root: &Path) -> io::Result<()> {
    check(root, true)?;
    let marker = root.join("FORMAT");
    check(&marker, false)?;
    let mut text = String::new();
    File::open(marker)?.take(64).read_to_string(&mut text)?;
    if text != FORMAT {
        return Err(invalid());
    }
    Ok(())
}

impl Workspace {
    #[cfg(any(not(feature = "vault"), test))]
    pub fn open(exe: &Path) -> io::Result<Self> {
        let root = exe.parent().ok_or_else(invalid)?.join("Workspace");
        Self::at(root)
    }

    pub fn at(root: PathBuf) -> io::Result<Self> {
        validate(&root)?;
        // The marker already exists. Opening it writable requires writable media.
        let lease = File::options()
            .read(true)
            .write(true)
            .open(root.join("FORMAT"))?;
        lease.try_lock()?;
        for name in ["devices", "library"] {
            let child = root.join(name);
            if !child.try_exists()? {
                fs::create_dir(&child)?;
            }
            check(&child, true)?;
        }
        Ok(Self {
            root,
            _lease: lease,
        })
    }

    pub fn path(&self) -> io::Result<PathBuf> {
        // Do not recreate an empty workspace if the drive disappears.
        check(&self.root, true)?;
        check(&self.root.join("FORMAT"), false)?;
        check(&self.root.join("devices"), true)?;
        Ok(self.root.clone())
    }
}

pub fn check_child(path: &Path, directory: bool) -> io::Result<()> {
    match check(path, directory) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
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

#[cfg(all(windows, not(feature = "smoke-test"), not(feature = "vault")))]
pub fn report() {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(owner: isize, text: *const u16, caption: *const u16, flags: u32) -> i32;
    }
    let text = "Vela could not open the portable workspace. Close any other copy, check the drive is writable and keep the original Workspace folder beside Vela.exe.\0".encode_utf16().collect::<Vec<_>>();
    let title = "Vela Portable\0".encode_utf16().collect::<Vec<_>>();
    // Both buffers are NUL-terminated and live until the synchronous call returns.
    unsafe {
        MessageBoxW(0, text.as_ptr(), title.as_ptr(), 0x10);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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

    #[test]
    fn portable_requires_a_valid_writable_exclusive_workspace() {
        let base = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let exe = base.join("Vela.exe");
        let root = base.join("Workspace");
        assert!(Workspace::open(&exe).is_err());
        assert!(!root.exists());
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("FORMAT"), "vela-portable-v2\n").unwrap();
        assert!(Workspace::open(&exe).is_err());
        assert!(!root.join("devices").exists());
        fs::write(root.join("FORMAT"), FORMAT).unwrap();
        let w = Workspace::open(&exe).unwrap();
        assert_eq!(w.path().unwrap(), root);
        assert!(Workspace::open(&exe).is_err());
        drop(w);
        assert!(Workspace::open(&exe).is_ok());
        fs::remove_dir_all(base).unwrap();
    }
}
