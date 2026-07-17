fn main() {
  // Explicit AppManifest::commands() so tauri-build autogenerates the
  // `allow-read-auth-token`/`deny-read-auth-token` permission pair for the
  // Task 4 scoped invoke() command (src/auth.rs) into
  // gen/schemas/acl-manifests.json. Without this the command has no ACL
  // permission at all and capabilities/default.json has nothing valid to
  // grant.
  tauri_build::try_build(
    tauri_build::Attributes::new()
      .app_manifest(tauri_build::AppManifest::new().commands(&["read_auth_token"])),
  )
  .expect("failed to run tauri-build");

  // Force the high-refresh interposing symbols (src/high_refresh.rs) into the
  // binary's dynamic symbol table so they override libgdk / libdrm for
  // WebKitGTK's in-process vblank monitor. See high_refresh_exports.txt.
  #[cfg(target_os = "linux")]
  {
    let list = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap())
      .join("high_refresh_exports.txt");
    println!("cargo:rustc-link-arg-bins=-Wl,--dynamic-list={}", list.display());
    println!("cargo:rerun-if-changed=high_refresh_exports.txt");
  }
}
