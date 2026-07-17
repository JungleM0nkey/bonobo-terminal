// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
  // Adaptive WebKitGTK rendering: disable the DMABUF renderer only on NVIDIA's
  // proprietary driver (GBM incompatibility -> blank windows, still present on
  // WebKitGTK 2.52.x), and leave the zero-copy GPU fast path enabled for
  // Intel / AMD / nouveau. Users can override via BONOBO_FORCE_DMABUF=0|1 or by
  // setting WEBKIT_DISABLE_DMABUF_RENDERER directly. Must run before the webview
  // initializes, so it lives here at the very top of main() and ships with every
  // launch path (GUI, .desktop, AppImage). See app_lib::graphics.
  #[cfg(target_os = "linux")]
  app_lib::graphics::configure_webkit_rendering();

  // Headless CLI mode: a recognized first argument (see cli::is_cli_command)
  // runs in the terminal and exits without ever constructing a window; a
  // bare invocation launches the GUI. The verb list is intentionally near-
  // empty today - this is just the dispatch shape so a future `watchdog`
  // subcommand (packaged-app orphan/crash-recovery watchdog, see
  // docs/roadmaps/desktop-app-tauri-v2.md Phase 4) can slot in later without
  // restructuring main.rs.
  let args: Vec<String> = std::env::args().skip(1).collect();
  if let Some(first) = args.first() {
    if app_lib::cli::is_cli_command(first) {
      std::process::exit(app_lib::cli::run(&args));
    }
  }
  app_lib::run();
}
