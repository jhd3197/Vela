#![cfg_attr(windows, windows_subsystem = "windows")]

mod activity;
mod devices;
#[cfg(feature = "portable")]
mod portable;
mod storage;
#[cfg(feature = "vault")]
mod vault;
use std::{
    io::Read,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};
use tauri::{webview::NewWindowResponse, Manager, Url, WebviewUrl, WebviewWindowBuilder};

fn endpoint(port: u16) -> Url {
    Url::parse(&format!("http://127.0.0.1:{port}/")).unwrap()
}

fn allowed(base: &Url, url: &Url) -> bool {
    base.origin() == url.origin() && url.username().is_empty() && url.password().is_none()
}

fn health(bytes: &[u8]) -> bool {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(bytes) else {
        return false;
    };
    value["status"] == "ok" && value["version"].as_str().is_some_and(|s| !s.is_empty())
}

fn ready(base: &Url) -> bool {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(3))
        .redirects(0)
        .build();
    let Ok(response) = agent.get(base.join("api/health").unwrap().as_str()).call() else {
        return false;
    };
    if response.status() != 200 {
        return false;
    }
    let mut body = Vec::new();
    response
        .into_reader()
        .take(4097)
        .read_to_end(&mut body)
        .is_ok()
        && body.len() <= 4096
        && health(&body)
}

// A personal browser window is created only by an explicit native launch.
// The dashboard, apps and controller have no command to drive or inspect it.
fn browser_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str() != Some("tauri.localhost")
}

fn open_browser(app: &tauri::AppHandle, args: &[String]) -> tauri::Result<()> {
    if args.len() != 3 || args[1] != "--browse" {
        return Ok(());
    }
    let Ok(url) = Url::parse(&args[2]) else {
        return Ok(());
    };
    if !browser_url(&url) {
        return Ok(());
    }
    if let Some(window) = app.get_webview_window("personal") {
        window.navigate(url)?;
        window.unminimize()?;
        return window.set_focus();
    }
    let profile = app.path().app_local_data_dir()?.join("personal-browser");
    std::fs::create_dir_all(&profile)?;
    WebviewWindowBuilder::new(app, "personal", WebviewUrl::External(url))
        .title("Vela · Personal browser")
        .data_directory(profile)
        .inner_size(1120., 780.)
        .on_navigation(browser_url)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()?;
    Ok(())
}

fn work_port(home: u16, raw: Option<&str>) -> Result<Option<u16>, std::io::Error> {
    let Some(value) = raw else { return Ok(None) };
    let port = value.parse::<std::num::NonZeroU16>().ok().map(|n| n.get());
    if port.is_none() || port == Some(home) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "VELA_WORK_PORT must name a different local server port",
        ));
    }
    Ok(port)
}

fn open_dashboard(
    app: &tauri::AppHandle,
    label: &str,
    title: &str,
    port: u16,
) -> tauri::Result<()> {
    // Cookies are scoped by hostname. A different port alone would leak
    // login state between local servers in the same WebView profile.
    let root = profile_root(app)?;
    let profile = if label.starts_with("device-") {
        root.join(format!("dashboard-{label}"))
    } else {
        root.join(format!("dashboard-{label}-{port}"))
    };
    #[cfg(feature = "portable")]
    portable::check_child(&profile, true)?;
    std::fs::create_dir_all(&profile)?;
    let base = endpoint(port);
    let online = ready(&base);
    let source = if online {
        WebviewUrl::External(base.clone())
    } else {
        WebviewUrl::App("index.html".into())
    };
    let connected = Arc::new(AtomicBool::new(online));
    let navigation_ready = connected.clone();
    let origin = base.clone();
    let mut builder = WebviewWindowBuilder::new(app, label, source);
    if label.starts_with("device-") {
        // A named, loopback-only device has no phone setup step. Settings
        // can still open the normal setup dialog explicitly.
        builder=builder.initialization_script(format!(
            "if (window === window.top && location.origin === 'http://127.0.0.1:{port}') localStorage.setItem('vela.welcome.v1','done');"
        ));
    }
    let window = builder
        .title(if online {
            title.to_owned()
        } else {
            format!("{title} - 127.0.0.1:{port}")
        })
        .data_directory(profile)
        .inner_size(1200., 820.)
        .min_inner_size(420., 480.)
        .on_navigation(move |url| {
            if navigation_ready.load(Ordering::Acquire) {
                allowed(&origin, url)
            } else {
                matches!(
                    (url.scheme(), url.host_str()),
                    ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
                ) && url.port().is_none()
            }
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()?;
    if !online {
        // A slow server must not block the UI or the other dashboard. Keep only
        // the app handle between probes so closing this window stops polling.
        let app = app.clone();
        let label = window.label().to_owned();
        let title = title.to_owned();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(2));
            if app.get_webview_window(&label).is_none() {
                break;
            }
            if !ready(&base) {
                continue;
            }
            let Some(window) = app.get_webview_window(&label) else {
                break;
            };
            connected.store(true, Ordering::Release);
            if window.navigate(base.clone()).is_ok() {
                let _ = window.set_title(&title);
                break;
            }
            connected.store(false, Ordering::Release);
        });
    }
    Ok(())
}

fn profile_root(_app: &tauri::AppHandle) -> tauri::Result<std::path::PathBuf> {
    #[cfg(feature = "portable")]
    return Ok(_app.state::<portable::Workspace>().path()?);
    #[cfg(not(any(feature = "smoke-test", feature = "portable")))]
    return _app.path().app_local_data_dir();
    #[cfg(all(feature = "smoke-test", not(feature = "portable")))]
    Ok(std::path::PathBuf::from(
        std::env::var_os("VELA_SMOKE_ROOT").expect("smoke directory"),
    ))
}

fn open_home(app: &tauri::AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("home") {
        window.unminimize()?;
        return window.set_focus();
    }
    let port = std::env::var("VELA_PORT")
        .ok()
        .and_then(|s| s.parse::<std::num::NonZeroU16>().ok())
        .map_or(7700, |v| v.get());
    open_dashboard(app, "home", "Vela", port)
}

// A plain launch always opens Devices, even when a server's environment
// was inherited. The temporary preview deliberately starts on its server.
fn wants_devices(argument: Option<&str>, preview: bool) -> bool {
    matches!(argument, Some("--devices" | "--smoke-devices")) || (argument.is_none() && !preview)
}

fn library_mode() -> bool {
    cfg!(feature = "portable")
        || wants_devices(
            std::env::args().nth(1).as_deref(),
            cfg!(feature = "smoke-test"),
        )
}

fn main() {
    let testing = std::env::args().nth(1).as_deref() == Some("--smoke-test");
    if (testing || std::env::args().nth(1).as_deref() == Some("--smoke-devices"))
        && !cfg!(feature = "smoke-test")
    {
        // A test run must never open the regular profile or focus a user's window.
        std::process::exit(2);
    }
    let mut context = tauri::generate_context!();
    if cfg!(feature = "smoke-test") {
        // Keep single-instance forwarding within one kind of launch. Otherwise
        // a preview can silently focus a personal dashboard instead of the demo.
        context.config_mut().identifier.push_str(if testing {
            ".test"
        } else if library_mode() {
            ".devicesTest"
        } else {
            ".preview"
        });
    }
    let builder = tauri::Builder::default();
    #[cfg(feature = "portable")]
    let builder = {
        context.config_mut().identifier.push_str(".portable");
        // Run before starting WebView2, while the process is single-threaded.
        std::env::remove_var("WEBVIEW2_USER_DATA_FOLDER");
        #[cfg(not(feature = "smoke-test"))]
        std::env::remove_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
        #[cfg(feature = "vault")]
        let workspace = {
            if std::env::args().nth(1).as_deref() != Some("--mounted") {
                vault::launch(context);
                return;
            }
            vault::mounted()
                .ok()
                .and_then(|p| portable::Workspace::at(p).ok())
                .unwrap_or_else(|| std::process::exit(3))
        };
        #[cfg(not(feature = "vault"))]
        let workspace = std::env::current_exe()
            .and_then(|exe| portable::Workspace::open(&exe))
            .unwrap_or_else(|_| {
                #[cfg(all(windows, not(feature = "smoke-test")))]
                portable::report();
                std::process::exit(3)
            });
        builder.manage(workspace)
    };
    // A drive owns its own lease. Never forward arguments from one device
    // library to a different drive or to the installed app.
    #[cfg(not(feature = "portable"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
        if args.get(1).is_some_and(|v| v == "--browse") {
            let _ = open_browser(app, &args);
            return;
        }
        if wants_devices(
            args.get(1).map(String::as_str),
            cfg!(feature = "smoke-test"),
        ) {
            let handle = app.clone();
            thread::spawn(move || {
                let _ = devices::show(&handle);
            });
            return;
        }
        if args.get(1).is_some_and(|v| v == "--server") {
            let handle = app.clone();
            thread::spawn(move || {
                let _ = open_home(&handle);
            });
            return;
        }
        if let Some(window) = app
            .get_webview_window("home")
            .or_else(|| app.get_webview_window("work"))
            .or_else(|| app.get_webview_window("personal"))
        {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));
    builder
        .manage(devices::Library::default())
        .invoke_handler(tauri::generate_handler![devices::devices])
        .setup(|app| {
            if library_mode() {
                devices::show(app.handle())?;
                return Ok(());
            }
            let port = match std::env::var("VELA_PORT") {
                Ok(raw) => raw.parse::<std::num::NonZeroU16>()?.get(),
                Err(_) => 7700,
            };
            let work = work_port(port, std::env::var("VELA_WORK_PORT").ok().as_deref())?;
            let title = if cfg!(feature = "smoke-test") {
                "Vela - Temporary preview"
            } else {
                "Vela"
            };
            open_dashboard(app.handle(), "home", title, port)?;
            if let Some(work) = work {
                open_dashboard(app.handle(), "work", "Vela · Work", work)?;
            }
            let args: Vec<_> = std::env::args().collect();
            open_browser(app.handle(), &args)?;
            Ok(())
        })
        .run(context)
        .expect("Vela Desktop failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normal_and_forwarded_launches_use_the_incoming_request() {
        assert!(wants_devices(None, false));
        assert!(wants_devices(Some("--devices"), false));
        assert!(!wants_devices(Some("--server"), false));
        assert!(!wants_devices(None, true));
        assert!(wants_devices(Some("--smoke-devices"), true));
        assert!(!wants_devices(Some("--smoke-test"), true));
    }

    #[test]
    fn personal_browser_only_opens_web_pages() {
        assert!(browser_url(
            &Url::parse("https://example.org/path").unwrap()
        ));
        for url in [
            "http://127.0.0.1:7700/",
            "https://tauri.localhost/",
            "file:///foo",
            "data:text/plain,test",
            "https://user:pass@example.org/",
            "javascript:void(0)",
        ] {
            assert!(!browser_url(&Url::parse(url).unwrap()));
        }
    }

    #[test]
    fn window_stays_on_configured_origin() {
        let base = endpoint(7700);
        assert!(allowed(&base, &base.join("apps/notes/").unwrap()));
        assert!(!allowed(&base, &endpoint(7701)));
        for url in [
            "https://127.0.0.1:7700",
            "http://127.0.0.1.example/",
            "file:///test",
            "http://user@127.0.0.1:7700",
        ] {
            assert!(!allowed(&base, &Url::parse(url).unwrap()));
        }
    }

    #[test]
    fn work_is_optional_and_never_aliases_home() {
        assert_eq!(work_port(7700, None).unwrap(), None);
        assert_eq!(work_port(7700, Some("7801")).unwrap(), Some(7801));
        for raw in ["0", "7700", "-1", "remote", "77777"] {
            assert!(work_port(7700, Some(raw)).is_err());
        }
    }

    #[test]
    fn malformed_status_shows_instructions() {
        assert!(health(br#"{"status":"ok","version":"1"}"#));
        assert!(!health(b"not a server"));
        assert!(!health(br#"{"status":"ok"}"#));
    }
}
