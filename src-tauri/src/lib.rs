use std::fs;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};

#[cfg(desktop)]
use std::net::{TcpListener, TcpStream};
#[cfg(desktop)]
use std::path::Path;
#[cfg(desktop)]
use std::sync::Mutex;
#[cfg(desktop)]
use std::thread;
#[cfg(desktop)]
use std::time::{Duration, Instant};

#[cfg(desktop)]
use tauri::{RunEvent, WebviewUrl, WebviewWindowBuilder};
#[cfg(desktop)]
use tauri_plugin_notification::NotificationExt;
#[cfg(desktop)]
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
#[cfg(desktop)]
use tauri_plugin_shell::ShellExt;
#[cfg(desktop)]
use tauri_plugin_updater::UpdaterExt;

#[cfg(desktop)]
struct SidecarState {
    child: Mutex<Option<CommandChild>>,
}

#[cfg(desktop)]
const PORT_BASE: u16 = 14200;

#[cfg(desktop)]
const PORT_RANGE: u16 = 21;

#[cfg(desktop)]
const SERVER_TIMEOUT_SECS: u64 = 90;

#[cfg(desktop)]
const SETTLE_MS: u64 = 800;

#[cfg(desktop)]
const UPDATE_CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

#[cfg(desktop)]
const UPDATER_PUBKEY_PLACEHOLDER: &str = "REPLACE_WITH_YOUR_PUBLIC_KEY";

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

fn civil_from_unix(secs: i64) -> (i64, u32, u32, u32, u32, u32) {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (h, mi, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (y, m as u32, d as u32, h as u32, mi as u32, s as u32)
}

fn timestamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let (y, mo, d, h, mi, s) = civil_from_unix(secs);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}Z")
}

fn log_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("cannot resolve the app data directory: {e}"))?;
    let logs = data_dir.join("logs");
    fs::create_dir_all(&logs).map_err(|e| format!("cannot create the logs directory: {e}"))?;
    Ok(logs)
}

fn app_log(app: &AppHandle, tag: &str, msg: impl AsRef<str>) {
    let msg = msg.as_ref();
    let logs = match log_dir(app) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[cp-invest] (log unavailable) {e}");
            return;
        }
    };
    let file = logs.join("terminal.log");
    if let Ok(meta) = fs::metadata(&file) {
        if meta.len() > 5 * 1024 * 1024 {
            let _ = fs::remove_file(logs.join("terminal.old.log"));
            let _ = fs::rename(&file, logs.join("terminal.old.log"));
        }
    }
    let line = format!("[{}] [{}] {}\n", timestamp(), tag, msg);
    match OpenOptions::new().create(true).append(true).open(&file) {
        Ok(mut f) => {
            if let Err(e) = f.write_all(line.as_bytes()) {
                eprintln!("[cp-invest] could not write the terminal log: {e}");
            }
        }
        Err(e) => eprintln!(
            "[cp-invest] could not open the terminal log at {}: {e}",
            file.display()
        ),
    }
    eprintln!("[{tag}] {msg}");
}

#[cfg(desktop)]
fn log_path_note(app: &AppHandle) -> String {
    match log_dir(app) {
        Ok(dir) => dir.join("terminal.log").display().to_string(),
        Err(_) => "(log folder unavailable)".into(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    builder = builder.plugin(tauri_plugin_notification::init());
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_shell::init())
            .plugin(tauri_plugin_updater::Builder::new().build())
            .manage(SidecarState {
                child: Mutex::new(None),
            });
    }
    let app = builder
        .setup(|app| {
            #[cfg(desktop)]
            {
                let handle = app.handle().clone();
                app_log(&handle, "boot", format!("CP INvest {APP_VERSION} starting (Tauri shell)"));
                thread::spawn(move || {
                    if let Err(err) = bootstrap(&handle) {
                        let reason = format!("{err}");
                        app_log(&handle, "fatal", &reason);
                        app_log(
                            &handle,
                            "fatal",
                            "the app will now close. If this happened right after installation, try \
                             launching it once more — antivirus scanners sometimes delay the first \
                             server start past the timeout. The reason above was also written to the log.",
                        );
                        let note = handle
                            .notification()
                            .builder()
                            .title("CP INvest — failed to start")
                            .body(format!(
                                "{reason} The full launch log is at {}",
                                log_path_note(&handle)
                            ))
                            .show();
                        if let Err(e) = note {
                            app_log(&handle, "fatal", format!("could not show the failure notification: {e}"));
                        }
                        std::process::exit(1);
                    }
                });

                let handle = app.handle().clone();
                thread::spawn(move || updater_loop(&handle));
            }
            #[cfg(mobile)]
            {
                let handle = app.handle().clone();
                app_log(&handle, "boot", format!("CP INvest {APP_VERSION} starting (Android companion shell)"));
                app_log(&handle, "boot", "pairing screen ready — connect to a CP INvest server to open the terminal");
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|_app_handle, _event| {
        #[cfg(desktop)]
        if let RunEvent::Exit = _event {
            app_log(_app_handle, "boot", "app closed — killing the embedded server");
            if let Some(state) = _app_handle.try_state::<SidecarState>() {
                if let Some(child) = state.child.lock().ok().and_then(|mut g| g.take()) {
                    let _ = child.kill();
                }
            }
        }
    });
}

#[cfg(desktop)]
fn updater_loop(app: &AppHandle) {
    app_log(app, "updater", "auto-update watcher started (checks every 6 hours)");
    loop {
        check_for_updates(app);
        thread::sleep(UPDATE_CHECK_INTERVAL);
    }
}

#[cfg(desktop)]
fn check_for_updates(app: &AppHandle) {
    let pubkey = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    if pubkey.is_empty() || pubkey.contains(UPDATER_PUBKEY_PLACEHOLDER) {
        app_log(
            app,
            "updater",
            "auto-update not configured (placeholder pubkey in tauri.conf.json) — see README §Auto-update; the app is fully functional without it",
        );
        return;
    }

    let updater = match app
        .updater_builder()
        .timeout(Duration::from_secs(30))
        .build()
    {
        Ok(updater) => updater,
        Err(err) => {
            app_log(app, "updater", format!("updater unavailable: {err}"));
            return;
        }
    };

    match tauri::async_runtime::block_on(updater.check()) {
        Ok(Some(update)) => {
            app_log(
                app,
                "updater",
                format!(
                    "update available: {} → {} — showing a notification (nothing is installed automatically)",
                    update.current_version, update.version
                ),
            );

            if let Err(err) = app
                .notification()
                .builder()
                .title("CP INvest — update available")
                .body(format!(
                    "Version {} is available (this install runs {}). Nothing is installed \
                     automatically — download the new installer from the GitHub Releases \
                     page when you are ready. Your data is kept: installing a newer version \
                     over this one replaces the program files and leaves the database and \
                     settings untouched.",
                    update.version, update.current_version
                ))
                .show()
            {
                app_log(app, "updater", format!("could not show the update notification: {err}"));
            }
        }
        Ok(None) => {
            app_log(app, "updater", "update check: running the latest version");
        }
        Err(err) => {
            app_log(app, "updater", format!("update check failed (offline or endpoint unreachable): {err}"));
        }
    }
}

#[cfg(desktop)]
fn to_sqlite_file_url(path: &Path) -> String {
    format!("file:{}", path.to_string_lossy().replace('\\', "/"))
}

#[cfg(desktop)]
fn port_memory_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("port-memory.json"))
}

#[cfg(desktop)]
fn remembered_port(app: &AppHandle) -> Option<u16> {
    let content = fs::read_to_string(port_memory_file(app)?).ok()?;
    let value: serde_json::Value = serde_json::from_str(&content).ok()?;
    let port = value.get("port")?.as_u64()?;
    if (1..=65535).contains(&port) {
        Some(port as u16)
    } else {
        None
    }
}

#[cfg(desktop)]
fn remember_port(app: &AppHandle, port: u16) {
    if let Some(path) = port_memory_file(app) {
        let payload = format!("{{\"port\":{port},\"savedAt\":\"{}\"}}\n", timestamp());
        let _ = fs::write(&path, payload);
    }
}

#[cfg(desktop)]
fn pick_port(app: &AppHandle) -> Result<u16, String> {
    if let Some(remembered) = remembered_port(app) {
        if TcpListener::bind(("127.0.0.1", remembered)).is_ok() {
            app_log(app, "boot", format!("remembered port {remembered} is free — opening there directly (no scan)"));
            return Ok(remembered);
        }
        app_log(app, "boot", format!("remembered port {remembered} is busy — picking a new default"));
    }
    for port in PORT_BASE..PORT_BASE + PORT_RANGE {
        if TcpListener::bind(("127.0.0.1", port)).is_ok() {
            remember_port(app, port);
            app_log(app, "boot", format!("default port moved to {port} — saved for the next launch"));
            return Ok(port);
        }
    }
    Err(format!(
        "no free port in {PORT_BASE}..={} on 127.0.0.1 (is another instance of the app already running?)",
        PORT_BASE + PORT_RANGE - 1
    ))
}

#[cfg(desktop)]
fn bootstrap(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let resource_dir: PathBuf = app
        .path()
        .resource_dir()
        .map_err(|e| format!("cannot resolve the installation directory: {e}"))?;
    let server_dir = resource_dir.join("app");
    if !server_dir.join("server.js").exists() {
        return Err(format!(
            "server bundle not found at {} — the installation looks incomplete; \
             reinstall the app",
            server_dir.display()
        )
        .into());
    }
    app_log(app, "boot", format!("installation verified: {}", server_dir.display()));

    let data_dir: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("cannot resolve the app data directory: {e}"))?;
    fs::create_dir_all(&data_dir)?;
    app_log(app, "boot", format!("app data directory: {}", data_dir.display()));

    let runtime_db = data_dir.join("custom.db");
    if !runtime_db.exists() {
        if let Some(parent) = data_dir.parent() {
            let legacy = parent.join("com.coffeecan.terminal").join("custom.db");
            if legacy.exists() {
                let _ = fs::copy(&legacy, &runtime_db);
            }
        }
    }
    if !runtime_db.exists() {
        let bundled_db = server_dir.join("db").join("custom.db");
        if bundled_db.exists() {
            fs::copy(&bundled_db, &runtime_db)?;
            app_log(
                app,
                "boot",
                format!(
                    "first run: seeded the database to {} (an existing database is NEVER \
                     overwritten — updates keep your data in place)",
                    runtime_db.display()
                ),
            );
        } else {
            return Err(format!(
                "bundled seed database not found at {} — the installation looks incomplete",
                bundled_db.display()
            )
            .into());
        }
    } else {
        app_log(
            app,
            "boot",
            format!("existing database found at {} (kept — updates never re-fetch)", runtime_db.display()),
        );
    }

    let user_cfg = data_dir.join("zai-config.json");
    let dot_cfg = data_dir.join(".z-ai-config");
    if user_cfg.exists() {
        let content = fs::read_to_string(&user_cfg)?;
        match serde_json::from_str::<serde_json::Value>(&content) {
            Ok(v) if v.get("baseUrl").is_some() && v.get("apiKey").is_some() => {
                fs::write(&dot_cfg, &content)?;
                app_log(app, "boot", "AI config activated (zai-config.json)");
            }
            _ => app_log(
                app,
                "boot",
                "zai-config.json is present but missing baseUrl/apiKey — AI features stay disabled (see README for the format)",
            ),
        }
    }

    let port = pick_port(app)?;
    app_log(app, "boot", format!("starting the embedded server on 127.0.0.1:{port}"));

    let db_url = to_sqlite_file_url(&runtime_db);
    let port_str = port.to_string();

    let sidecar = app
        .shell()
        .sidecar("app-server")
        .map_err(|e| format!("cannot resolve the app-server sidecar: {e}"))?;
    let (mut rx, child) = sidecar
        .args(["server.js"])
        .current_dir(&server_dir)
        .env("PORT", &port_str)
        .env("HOSTNAME", "127.0.0.1")
        .env("NODE_ENV", "production")
        .env("DATABASE_URL", &db_url)
        .env("USERPROFILE", &data_dir)
        .env("HOME", &data_dir)
        .spawn()
        .map_err(|e| format!("failed to start the embedded server: {e}"))?;
    app_log(app, "boot", format!("embedded server process spawned (port {port})"));

    let stderr_app = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
            if let CommandEvent::Stderr(bytes) = event {
                let text = String::from_utf8_lossy(&bytes).trim().to_string();
                if text.is_empty() {
                    continue;
                }
                let capped: String = text.chars().take(500).collect();
                app_log(&stderr_app, "server", &capped);
            }
        }
    });

    {
        let state = app.state::<SidecarState>();
        let mut guard = state
            .child
            .lock()
            .map_err(|_| "sidecar state lock poisoned")?;
        *guard = Some(child);
    }

    if let Err(err) = wait_and_open_window(app, port) {
        if let Some(child) = app
            .state::<SidecarState>()
            .child
            .lock()
            .ok()
            .and_then(|mut g| g.take())
        {
            let _ = child.kill();
        }
        return Err(err);
    }
    app_log(app, "boot", "launch complete — the terminal window is open");
    Ok(())
}

#[cfg(desktop)]
fn wait_and_open_window(app: &AppHandle, port: u16) -> Result<(), Box<dyn std::error::Error>> {
    let addr = format!("127.0.0.1:{port}");
    let deadline = Duration::from_secs(SERVER_TIMEOUT_SECS);
    let started = Instant::now();
    loop {
        if TcpStream::connect(&addr).is_ok() {
            break;
        }
        if started.elapsed() >= deadline {
            return Err(format!(
                "the embedded server did not start within {SERVER_TIMEOUT_SECS} s ({addr})"
            )
            .into());
        }
        thread::sleep(Duration::from_millis(500));
    }

    thread::sleep(Duration::from_millis(SETTLE_MS));
    app_log(app, "boot", format!("server ready on http://{addr}/"));

    let url = format!("http://127.0.0.1:{port}/")
        .parse()
        .map_err(|e| format!("internal URL parse error: {e}"))?;
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
        .title("CP INvest — Stock Research Terminal")
        .inner_size(1440.0, 900.0)
        .min_inner_size(390.0, 640.0)
        .center()
        .build()?;
    Ok(())
}
