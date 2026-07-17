mod auth;
pub mod cli;
#[cfg(target_os = "linux")]
pub mod graphics;
#[cfg(target_os = "linux")]
pub mod high_refresh;
mod sidecar;

use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_log::{Target, TargetKind};

/// Shown on the setup()-time failure paths below (sidecar never became
/// healthy, or the main window failed to build). Before this fix those paths
/// only did `log::error!`, which — combined with `main.rs`'s
/// `windows_subsystem = "windows"` hiding stdout in release, and the log
/// plugin previously being registered only under `cfg!(debug_assertions)` —
/// left a windowless, log-free zombie process with no visible signal
/// anything went wrong. This logs (now always to a real target, see the log
/// plugin registration below), best-effort shows a native error dialog, and
/// guarantees the process actually exits non-zero either way.
fn fail_fast(handle: &tauri::AppHandle, message: &str) {
  log::error!("{message}");

  let exit_handle = handle.clone();
  handle
    .dialog()
    .message(message.to_string())
    .title("bonobo-terminal — startup failed")
    .kind(MessageDialogKind::Error)
    .show(move |_| {
      exit_handle.exit(1);
    });

  // Fallback in case the dialog backend never calls back at all (e.g. no
  // display server / headless CI): don't let the process hang around as a
  // windowless zombie waiting on a dialog that will never resolve.
  let fallback_handle = handle.clone();
  std::thread::spawn(move || {
    std::thread::sleep(std::time::Duration::from_secs(5));
    fallback_handle.exit(1);
  });
}

/// Flip WebKit's near-60fps preference off on the main webview (on by default;
/// opted out with `BONOBO_HIGH_REFRESH=0`). No-op on non-Linux and when opted
/// out; the symbol-level vblank/mm interposition is handled separately in
/// `high_refresh.rs` and needs no per-window call.
#[cfg(target_os = "linux")]
fn apply_high_refresh(handle: &tauri::AppHandle) {
  use tauri::Manager;
  if let Some(window) = handle.get_webview_window("main") {
    if let Err(e) = window.with_webview(|platform| {
      crate::high_refresh::disable_near_60fps(&platform.inner());
    }) {
      log::warn!("[high-refresh] could not reach the webview to flip near-60 ({e})");
    }
  }
}

#[cfg(not(target_os = "linux"))]
fn apply_high_refresh(_handle: &tauri::AppHandle) {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default().setup(|app| {
    // Registered unconditionally (previously gated on `cfg!(debug_assertions)`,
    // which made every `log::error!`/`log::warn!` call in this crate a no-op
    // in release builds — the exact condition that let a release-mode sidecar
    // failure vanish silently). Explicit `LogDir` target (in addition to the
    // default `Stdout`, which `windows_subsystem = "windows"` hides in
    // release anyway) so a release failure leaves a real trail at the OS
    // app-log directory (see `tauri_plugin_log::TargetKind::LogDir` docs for
    // the per-platform path).
    app.handle().plugin(
      tauri_plugin_log::Builder::default()
        .level(log::LevelFilter::Info)
        .targets([
          Target::new(TargetKind::Stdout),
          Target::new(TargetKind::LogDir { file_name: None }),
        ])
        .build(),
    )?;

    // Re-emit the graphics decision log (recorded in main() before the logger
    // existed) so a release bug report captures the rendering path in LogDir.
    #[cfg(target_os = "linux")]
    for line in crate::graphics::rendering_log() {
      log::info!("[graphics] {line}");
    }

    #[cfg(target_os = "linux")]
    log::info!("{}", crate::high_refresh::status_line());

    // Sidecar spawn: always on in release builds; opt-in during `cargo
    // tauri dev` via BONOBO_TAURI_SIDECAR=1 so the debug build can also be
    // exercised headless (e.g. via the MCP bridge) without a live sidecar
    // by default.
    //
    // Window construction is always done here in setup() rather than left
    // to Tauri's config-driven auto-creation, because the two modes need
    // different `WebviewUrl`s (the bundled `app://` asset origin vs. the
    // sidecar's own loopback origin) and that can't be decided until the
    // sidecar has actually resolved a port. `tauri.conf.json`'s single
    // `app.windows[0]` entry has `"create": false` so Tauri's internal
    // pre-setup window-creation pass (`app.rs::setup`, which iterates
    // `config().app.windows.iter().filter(|w| w.create)` before this
    // closure runs) skips it entirely — it stays around purely as the
    // shared title/size/resizable source of truth for the non-sidecar
    // path via `WebviewWindowBuilder::from_config`.
    let sidecar_mode =
      cfg!(not(debug_assertions)) || std::env::var("BONOBO_TAURI_SIDECAR").as_deref() == Ok("1");
    if sidecar_mode {
      let handle = app.handle().clone();
      tauri::async_runtime::spawn(async move {
        match crate::sidecar::spawn_and_wait_ready(&handle).await {
          Ok(port) => {
            let url = format!("http://127.0.0.1:{port}/")
              .parse()
              .expect("valid loopback url");
            if let Err(e) = tauri::WebviewWindowBuilder::new(
              &handle,
              "main",
              tauri::WebviewUrl::External(url),
            )
            .title("bonobo-terminal")
            .inner_size(1440.0, 900.0)
            .resizable(true)
            .build()
            {
              fail_fast(
                &handle,
                &format!("bonobo-terminal failed to start: could not open the app window ({e})."),
              );
            } else {
              apply_high_refresh(&handle);
            }
          }
          Err(e) => {
            fail_fast(
              &handle,
              &format!(
                "bonobo-terminal failed to start: the background service did not become ready ({e})."
              ),
            );
          }
        }
      });
    } else {
      // Legacy path: unchanged behavior from before Task 3, just built
      // explicitly instead of via Tauri's automatic pre-setup pass. Uses
      // the config's default `WebviewUrl` (App("index.html")), which
      // resolves to `build.devUrl` under `cargo tauri dev` and
      // `build.frontendDist` in a bundled build.
      tauri::WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?
        .build()?;
      apply_high_refresh(app.handle());
    }

    Ok(())
  });

  // Dev-only MCP bridge: lets an agent (tauri-mcp-server) drive the real app
  // for testing - DOM snapshots, clicks, console logs, IPC calls. Compiled
  // out of release builds entirely; bound to loopback so nothing off-machine
  // can reach it. Needs `withGlobalTauri` (tauri.dev.conf.json, merged in via
  // `cargo tauri dev --config src-tauri/tauri.dev.conf.json`) to talk to the
  // webview.
  #[cfg(debug_assertions)]
  let builder = builder.plugin(
    tauri_plugin_mcp_bridge::Builder::new()
      .bind_address("127.0.0.1")
      .build(),
  );

  // Sidecar plugin: registered unconditionally so the Rust API is present
  // for `setup()` to use in Task 2 regardless of the BONOBO_TAURI_SIDECAR
  // flag (the flag only gates whether setup() invokes the sidecar spawn,
  // not whether the plugin machinery itself is available).
  let builder = builder.plugin(tauri_plugin_shell::init());

  // Opener plugin: lets the frontend route external link clicks
  // (bonobo.sh, GitHub, docs, ...) to the OS default browser instead of
  // the webview trying (and being denied) to navigate itself. Granted via
  // the dedicated `capabilities/opener.json` (needs its own `remote.urls`
  // entry, same reason as `auth-token.json`/`updater.json`: the production
  // window's sidecar loopback origin is a "remote" origin per Tauri's ACL).
  let builder = builder.plugin(tauri_plugin_opener::init());

  // Updater plugin (Task 8): checks `plugins.updater.endpoints` in
  // tauri.conf.json for a newer release. Desktop-only (macOS/Windows/Linux —
  // no mobile support upstream), matching the target-scoped Cargo.toml dep.
  // The JS-side `check()`/`downloadAndInstall()` API is exposed to the
  // webview via the `updater:default` permission in the dedicated
  // `capabilities/updater.json` (NOT `capabilities/default.json` — the
  // production window navigates to the sidecar's own loopback origin, which
  // Tauri's ACL treats as remote, exactly like the auth-token handoff below;
  // see that capability file's own comment for the full rationale).
  #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
  let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

  // Process plugin: pairs with the updater above so the frontend's
  // post-install flow can call relaunch() after downloadAndInstall()
  // succeeds. Same desktop-only scope and same capabilities/updater.json
  // grant (relaunch is only ever invoked right after an update install, so
  // it rides on the updater capability rather than a dedicated file).
  #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
  let builder = builder.plugin(tauri_plugin_process::init());

  // Native error dialog for the setup()-time `fail_fast()` paths above
  // (sidecar never became healthy / main window failed to build). Rust-side
  // use only — nothing in the webview calls into this plugin, so it needs no
  // capability/ACL grant (those gate JS `invoke()`, not backend calls).
  let builder = builder.plugin(tauri_plugin_dialog::init());

  // Scoped auth-token handoff (Task 4): the ONLY invoke() command exposed
  // to the webview, reads exactly USER_DATA_DIR/.auth-token and nothing
  // else. See auth.rs for why this can't just be app.path().app_data_dir().
  //
  // Built via `.build()` + `.run(callback)` (rather than the single-call
  // `.run(context)` convenience method) so the callback can observe
  // `RunEvent`s and kill the sidecar on exit (Task 5). This is the fast,
  // cooperative-exit path: it fires on a normal window close or app quit.
  // It deliberately can NOT cover a hard `kill -9` of this Tauri process
  // itself, since that runs no Rust code at all — that case is what the
  // separate Phase 4 orphan watchdog (`server/scripts/bonobo-desktop-watchdog.ts`)
  // exists to back up.
  let app = builder
    .invoke_handler(tauri::generate_handler![auth::read_auth_token])
    .build(tauri::generate_context!())
    .expect("error while building tauri application");

  app.run(|app_handle, event| {
    if let tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit = event {
      if let Some(handle) = app_handle.try_state::<crate::sidecar::SidecarHandle>() {
        if let Some(child) = handle.0.lock().unwrap().take() {
          let _ = child.kill();
        }
      }
    }
  });
}
