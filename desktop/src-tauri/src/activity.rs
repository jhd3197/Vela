//! What this computer has left to use, for the library's Resources page.
//! Totals only. No process names, paths or per-user details.
use serde_json::{json, Value};
use std::path::Path;

/// `cpu` counts processor time since startup. The page compares two readings.
/// Anything Windows does not report stays null and shows as unavailable.
#[cfg(windows)]
pub fn summary(root: &Path) -> Value {
    json!({"cpu":processor(), "memory":memory(), "drive":crate::storage::capacity(root)})
}

#[cfg(not(windows))]
pub fn summary(_root: &Path) -> Value {
    json!({"cpu":null, "memory":null, "drive":null})
}

#[cfg(windows)]
fn processor() -> Option<Value> {
    // A FILETIME is two little-endian halves of one 64-bit tick count.
    #[repr(C)]
    #[derive(Default)]
    struct Ticks {
        low: u32,
        high: u32,
    }
    impl Ticks {
        fn value(&self) -> u64 {
            u64::from(self.high) << 32 | u64::from(self.low)
        }
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemTimes(idle: *mut Ticks, kernel: *mut Ticks, user: *mut Ticks) -> i32;
    }
    let (mut idle, mut kernel, mut user) = (Ticks::default(), Ticks::default(), Ticks::default());
    // All three writable outputs live through this call.
    let ok = unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) };
    // Kernel time includes idle time.
    (ok != 0).then(|| json!({"idle":idle.value(), "total":kernel.value() + user.value()}))
}

#[cfg(windows)]
fn memory() -> Option<Value> {
    // MEMORYSTATUSEX. Windows checks the declared length.
    #[repr(C)]
    #[derive(Default)]
    struct Status {
        length: u32,
        load: u32,
        total: u64,
        available: u64,
        other: [u64; 5],
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(status: *mut Status) -> i32;
    }
    let mut status = Status {
        length: std::mem::size_of::<Status>() as u32,
        ..Status::default()
    };
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
    (ok != 0).then(|| json!({"available":status.available, "total":status.total}))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn reports_plausible_totals_for_this_computer() {
        let first = summary(&std::env::temp_dir());
        std::thread::sleep(std::time::Duration::from_millis(120));
        let second = summary(&std::env::temp_dir());
        let read = |value: &Value, group: &str, key: &str| value[group][key].as_u64().unwrap();
        assert!(read(&second, "cpu", "total") > read(&first, "cpu", "total"));
        assert!(read(&second, "cpu", "idle") <= read(&second, "cpu", "total"));
        for group in ["memory", "drive"] {
            assert!(read(&first, group, "total") > 0);
            assert!(read(&first, group, "available") <= read(&first, group, "total"));
        }
    }

    #[test]
    fn a_missing_drive_leaves_the_other_readings() {
        let missing = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let report = summary(&missing);
        assert!(report["drive"].is_null() && report["memory"]["total"].is_u64());
    }
}
