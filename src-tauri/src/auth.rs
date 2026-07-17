//! Scoped auth-token handoff to the webview.
//!
//! The production window now loads from the sidecar's own loopback origin
//! (Task 3), which means the webview has no way to get the bearer token
//! bonobo-terminal's backend requires (`server/.auth-token` migrated to
//! `USER_DATA_DIR/.auth-token` in Phase 2) into `localStorage` the way a
//! plain browser hitting `bun run dev` does. Rather than grant the webview
//! a general filesystem-read capability, this is exactly one narrow
//! `#[tauri::command]` that reads exactly one file and returns its
//! contents.
//!
//! Path resolution note: `USER_DATA_DIR` (`server/src/config/paths.ts`) is
//! hardcoded to `join(process.env.HOME ?? "/tmp", ".bonobo-terminal")` — it
//! is NOT read from an env var override (the `USER_DATA_DIR` env var
//! `sidecar.rs` sets when spawning the sidecar is, per that file, actually
//! unused by the server today). It is also NOT the same as Tauri's own
//! `app.path().app_data_dir()`, which resolves to a Tauri-convention path
//! (e.g. `~/.local/share/com.bonobo.terminal` on Linux, from this app's
//! `identifier` in `tauri.conf.json`). So this command derives the same
//! `$HOME/.bonobo-terminal` path the server computes, via
//! `app.path().home_dir()` (confirmed to resolve to `$HOME` on Linux/macOS
//! in tauri's own desktop path resolver), rather than `app_data_dir()`.
use tauri::Manager;

#[tauri::command]
pub fn read_auth_token(app: tauri::AppHandle) -> Result<String, String> {
  let home_dir = app.path().home_dir().map_err(|e| e.to_string())?;
  let token_path = home_dir.join(".bonobo-terminal").join(".auth-token");
  std::fs::read_to_string(&token_path)
    .map(|s| s.trim().to_string())
    .map_err(|e| format!("failed to read auth token at {}: {e}", token_path.display()))
}
