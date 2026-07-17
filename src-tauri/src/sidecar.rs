//! Spawns the `bonobo-server` sidecar (registered via `tauri-plugin-shell`
//! in `lib.rs`), writes the Phase 4 owner marker so the Bun-side watchdog
//! (`server/src/services/llama/process/ownerMarker.ts`) can recognize this
//! process as the GUI owner, and polls the sidecar's `/health` endpoint
//! until it responds or a timeout elapses.
//!
//! Gated by `BONOBO_TAURI_SIDECAR` in `lib.rs::run()` — always on in release
//! builds, opt-in during `cargo tauri dev` so the debug build can also be
//! driven headless (e.g. via the MCP bridge) without a live sidecar.

use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

const MAX_FIELD_LEN: usize = 128;
const HEALTH_TIMEOUT: Duration = Duration::from_secs(20);
const HEALTH_POLL_INTERVAL: Duration = Duration::from_millis(300);

/// Managed state holding the spawned sidecar's `CommandChild`. Task 5's
/// `RunEvent::Exit` handler looks this up to kill the sidecar on quit.
pub struct SidecarHandle(pub Mutex<Option<CommandChild>>);

/// Mirrors ownerMarker.ts's FIELD_ALLOWED_RE exactly: [A-Za-z0-9._\-/@:]
fn sanitize_field(value: &str) -> String {
  value
    .chars()
    .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/' | '@' | ':'))
    .take(MAX_FIELD_LEN)
    .collect()
}

/// Mirrors ownerMarker.ts's markerDir(): XDG_RUNTIME_DIR/bonobo-terminal,
/// falling back to <tmpdir>/bonobo-terminal-<uid>/bonobo-terminal.
///
/// uid-fallback naming: `libc` is already a transitive dependency of this
/// crate (pulled in by the gtk/atk stack that tauri's Linux runtime uses),
/// so `libc::geteuid()` gives the real per-uid fallback path the TS side
/// expects (`process.getuid()`), rather than a hardcoded literal, at zero
/// extra compile cost. On non-unix targets there's no equivalent syscall
/// (and the TS side's `process.getuid` is itself `undefined` on Windows,
/// falling back to the literal `"user"`), so this mirrors that fallback.
fn marker_dir() -> PathBuf {
  if let Ok(xdg) = env::var("XDG_RUNTIME_DIR") {
    if !xdg.is_empty() {
      return PathBuf::from(xdg).join("bonobo-terminal");
    }
  }
  #[cfg(unix)]
  let uid_component = format!("bonobo-terminal-{}", unsafe { libc::geteuid() });
  #[cfg(not(unix))]
  let uid_component = "bonobo-terminal-user".to_string();

  env::temp_dir().join(uid_component).join("bonobo-terminal")
}

fn marker_path() -> PathBuf {
  marker_dir().join("owner")
}

/// Writes the marker atomically (tmp file + rename), matching
/// ownerMarker.ts's writeOwnerMarker exactly: same 5 fields, same order,
/// same key=value\n-per-line format, same trailing newline.
pub fn write_owner_marker(pid: u32, exe: &str, user: &str) -> std::io::Result<()> {
  let dir = marker_dir();
  fs::create_dir_all(&dir)?;
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
  }

  let started_at = SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_secs())
    .unwrap_or(0);

  let contents = format!(
    "mode={}\npid={}\nexe={}\nuser={}\nstarted_at={}\n",
    sanitize_field("gui"),
    pid,
    sanitize_field(exe),
    sanitize_field(user),
    started_at,
  );

  let target = marker_path();
  let tmp = target.with_extension("tmp");
  fs::write(&tmp, contents)?;
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&tmp, fs::Permissions::from_mode(0o644))?;
  }
  fs::rename(&tmp, &target)?;
  Ok(())
}

/// Binds an ephemeral loopback port and immediately drops the listener,
/// handing the freed port number to the sidecar to bind instead.
fn pick_free_port() -> Result<u16, String> {
  let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
  listener.local_addr().map(|a| a.port()).map_err(|e| e.to_string())
}

/// Blocking single-attempt GET of `/health` on 127.0.0.1:<port>. Returns
/// `true` if the response status line is a 2xx.
///
/// Implemented as a raw `std::net::TcpStream` HTTP/1.0 request rather than
/// pulling in an HTTP client crate: `reqwest` is in this workspace's
/// `Cargo.lock` but only for tauri's mobile-target updater code path (not
/// reachable from the `x86_64-unknown-linux-gnu` desktop target actually
/// being built here — confirmed via `cargo tree -i reqwest` returning
/// nothing without `--target all`), so using it directly would mean
/// compiling a genuinely new dependency, not a free one. `tauri_plugin_http`
/// isn't a dependency at all yet. A `/health` check is one GET request with
/// a trivial JSON body, well within what a dozen lines of `std::net` can
/// handle, so it's not worth either cost.
fn health_check_once(port: u16) -> bool {
  let stream = match TcpStream::connect(("127.0.0.1", port)) {
    Ok(s) => s,
    Err(_) => return false,
  };
  let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
  let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
  let mut stream = stream;
  let request = format!(
    "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
  );
  if stream.write_all(request.as_bytes()).is_err() {
    return false;
  }
  let mut response = String::new();
  if stream.read_to_string(&mut response).is_err() {
    // A non-UTF8 or truncated body still leaves us a readable status line
    // in most cases; fall through and let the empty-string check below
    // fail closed instead of panicking.
  }
  response
    .lines()
    .next()
    .map(|status_line| {
      // "HTTP/1.1 200 OK" -> status code token is the 2nd whitespace field.
      status_line
        .split_whitespace()
        .nth(1)
        .map(|code| code.starts_with('2'))
        .unwrap_or(false)
    })
    .unwrap_or(false)
}

/// Blocks (on a spawn_blocking thread — see `poll_health`) polling
/// `/health` until it succeeds or `HEALTH_TIMEOUT` elapses.
fn poll_health_blocking(port: u16) -> Result<(), String> {
  let deadline = Instant::now() + HEALTH_TIMEOUT;
  loop {
    if health_check_once(port) {
      return Ok(());
    }
    if Instant::now() >= deadline {
      return Err(format!(
        "sidecar never became healthy at http://127.0.0.1:{port}/health within {:?}",
        HEALTH_TIMEOUT
      ));
    }
    std::thread::sleep(HEALTH_POLL_INTERVAL);
  }
}

/// Async wrapper around the blocking poll loop, run on a `spawn_blocking`
/// thread so it never parks the async runtime's worker threads.
async fn poll_health(port: u16) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || poll_health_blocking(port))
    .await
    .map_err(|e| format!("health poll task panicked: {e}"))?
}

/// Resolves the directory the sidecar should treat as `BONOBO_RESOURCE_DIR`
/// (i.e. the parent of its `data/` folder — see
/// `server/src/config/paths.ts`'s `SERVER_ROOT`/`SERVER_DATA_DIR`).
///
/// **Runtime existence check, not `cfg!(debug_assertions)`, and why:**
/// `tauri.conf.json` now DOES declare a `bundle.resources` entry copying
/// `server/data` into the packaged app (added in Phase 6) — so in a real
/// packaged install, `resource_dir()/data` genuinely exists and resolves
/// correctly with no fallback needed. But a raw `cargo build`/`cargo tauri
/// build --no-bundle` binary run straight out of `target/<profile>/` never
/// goes through that bundling step at all, so it still needs the fallback
/// below. Tauri's own `resource_dir_from()` heuristic
/// (`tauri-utils-2.9.3/src/platform.rs`) resolves to the raw executable's
/// own directory whenever the binary sits directly under a
/// `target/<any-profile>/` directory next to a `.cargo-lock` file — and that
/// heuristic fires for **both** `target/debug/` and `target/release/`, since
/// `.cargo-lock` is an ordinary Cargo-created file present in both profiles.
/// Gating this fallback on `cfg!(debug_assertions)` would therefore only
/// cover half the problem: a `cargo build --release` binary run directly out
/// of `target/release/` (exactly what `cargo tauri build --no-bundle` — this
/// phase's own designated release verification method, see Task 6 — produces)
/// hits the identical empty-resource-dir crash
/// (`ENOENT: .../target/release/data/model-presets.json`) that debug mode
/// was already known to hit. Confirmed by direct manual reproduction of the
/// release binary while fixing this bug (see task-2-report.md).
///
/// So instead of branching on the build profile, check what `resource_dir()`
/// actually resolved to: if `<resolved>/data` exists on disk, trust it as-is
/// (this is exactly the packaged-install case now that `bundle.resources`
/// copies `server/data` in — `resource_dir()/data` genuinely exists there and
/// this fallback correctly never fires). If it doesn't exist — the raw
/// cargo-output-directory case, hit by dev OR a `--no-bundle` release
/// binary — fall back to the monorepo's real, populated resource root:
/// `CARGO_MANIFEST_DIR/../server` (this crate's own `src-tauri/`, known at
/// compile time).
fn resolve_resource_dir(app: &AppHandle) -> Result<PathBuf, String> {
  let resolved = app.path().resource_dir().map_err(|e| format!("resource_dir: {e}"))?;
  if resolved.join("data").exists() {
    return Ok(resolved);
  }
  let dev_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../server");
  Ok(dev_dir.canonicalize().unwrap_or(dev_dir))
}

/// Returns the resolved port once the sidecar's /health endpoint responds
/// ok, or an error if it never comes up within the timeout. Spawns the
/// sidecar, writes the Phase 4 owner marker, and stores the CommandChild in
/// managed state (Task 5's RunEvent::Exit handler looks it up to kill it on
/// quit).
pub async fn spawn_and_wait_ready(app: &AppHandle) -> Result<u16, String> {
  let port = pick_free_port()?;

  let resource_dir = resolve_resource_dir(app)?;
  let user_data_dir = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("app_data_dir: {e}"))?;

  let (mut rx, child) = app
    .shell()
    .sidecar("bonobo-server")
    .map_err(|e| format!("sidecar resolve: {e}"))?
    .env(
      "BONOBO_RESOURCE_DIR",
      resource_dir.to_string_lossy().to_string(),
    )
    .env(
      "USER_DATA_DIR",
      user_data_dir.to_string_lossy().to_string(),
    )
    .env("PORT", port.to_string())
    .spawn()
    .map_err(|e| format!("sidecar spawn: {e}"))?;

  let pid = child.pid();
  let exe = std::env::current_exe()
    .map(|p| p.to_string_lossy().to_string())
    .unwrap_or_default();
  let user = std::env::var("USER").unwrap_or_default();
  if let Err(e) = write_owner_marker(pid, &exe, &user) {
    log::warn!("failed to write owner marker: {e}");
  }

  // Drain stdout/stderr so the child's pipes never back up and block it.
  tauri::async_runtime::spawn(async move {
    while rx.recv().await.is_some() {
      // Discarded for now; a future enhancement could forward these to
      // tauri-plugin-log.
    }
  });

  app.manage(SidecarHandle(Mutex::new(Some(child))));

  poll_health(port).await?;
  Ok(port)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn sanitize_field_strips_disallowed_characters_and_caps_length() {
    let dirty = format!("evil'\"; rm -rf /\n{}", "a".repeat(200));
    let clean = sanitize_field(&dirty);
    assert!(!clean.contains(['\'', '"', ';', '\n', ' ']));
    assert!(clean.len() <= MAX_FIELD_LEN);
  }

  #[test]
  fn write_owner_marker_round_trips_readable_fields() {
    let dir = std::env::temp_dir().join(format!(
      "bonobo-marker-rust-test-{}",
      std::process::id()
    ));
    std::env::set_var("XDG_RUNTIME_DIR", &dir);
    write_owner_marker(4242, "/opt/bonobo/bonobo-server", "testuser").unwrap();
    let contents = fs::read_to_string(marker_path()).unwrap();
    assert!(contents.contains("mode=gui\n"));
    assert!(contents.contains("pid=4242\n"));
    assert!(contents.contains("exe=/opt/bonobo/bonobo-server\n"));
    let _ = fs::remove_dir_all(&dir);
  }
}
