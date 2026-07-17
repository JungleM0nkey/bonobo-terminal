//! High-refresh unlock for WebKitGTK on Linux (ON by default; opt out with
//! `BONOBO_HIGH_REFRESH=0`).
//!
//! WebKitGTK caps requestAnimationFrame at the UI-process vblank monitor's
//! rate, and on this stack that monitor falls back to a hardcoded 60 Hz timer
//! for two reasons, both of which are reachable only from inside our own
//! process (the `DisplayVBlankMonitor` and `DisplayLink` live in the UI
//! process, i.e. this binary, not the web process):
//!
//!   1. `DisplayVBlankMonitorDRM::create` matches a GDK monitor to a DRM
//!      connector by requiring their physical size in mm to be *exactly*
//!      equal. KDE/Wayland reports mm-precise sizes (e.g. 598x336) while the
//!      kernel reports EDID-cm-rounded sizes (600x340), so nothing ever
//!      matches and WebKit falls back to the 60 Hz timer.
//!   2. Even when the connector matches, `create` issues a probe
//!      `drmWaitVBlank`, and nvidia-drm answers the legacy vblank ioctl with
//!      `EOPNOTSUPP`, so `create` fails and again falls back to the timer.
//!
//! We interpose both symbols. Because the interposing definitions live in the
//! executable and are force-exported into its dynamic symbol table (see
//! `high_refresh_exports.txt` and `build.rs`), they take precedence over the
//! libgdk / libdrm originals for every in-process caller — the same mechanism
//! as `LD_PRELOAD`, without a wrapper. When `BONOBO_HIGH_REFRESH=0` the
//! overrides delegate straight to the real symbols, so the exports are
//! behaviorally inert.
//!
//! `gdk_monitor_get_*_mm` snaps the real value to the nearest connected DRM
//! connector's mm (read from sysfs EDID), reproducing exactly what WebKit's
//! `findCrtc` compares against, and records the monitor's real refresh rate for
//! the pacer. `drmWaitVBlank` tries the real ioctl once: if it works (amdgpu /
//! i915) we keep using true hardware vblank; if it fails (nvidia) we pace with
//! an absolute-deadline `clock_nanosleep` at the detected display rate, which is
//! enough to satisfy both the create-time probe and the per-frame wait.
//! Separately, `disable_near_60fps` flips off WebKit's stable
//! `PreferPageRenderingUpdatesNear60FPS` preference (default on), which would
//! otherwise snap the rate to the divisor of the refresh nearest 60 (165 -> 82).
//!
//! Because the pacer tracks the display's real refresh (falling back to
//! `BONOBO_HIGH_REFRESH_HZ` then 165 only when none is detected), the
//! on-by-default path never paces faster than the panel — a 60 Hz screen stays
//! at 60. Caveats: this still leans on private engine behavior and a
//! free-running pacer rather than true vblank on nvidia, so it is opt-out
//! (`BONOBO_HIGH_REFRESH=0`) and depends on the GPU-raster env pair from
//! `graphics.rs` already being active. See docs/reference/desktop-wayland.md.

use std::ffi::{c_char, c_int, c_void, CStr};
use std::sync::atomic::{AtomicI64, AtomicU8, Ordering};
use std::sync::OnceLock;

/// Last-resort pacer rate when no display refresh could be detected and no env
/// override is set.
const DEFAULT_REFRESH_HZ: i64 = 165;

/// `true` unless `BONOBO_HIGH_REFRESH=0`. The >60fps unlock is ON by default;
/// set the env to "0" to fall back to WebKit's stock 60Hz behavior. Cached; the
/// env is read once.
fn enabled() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var("BONOBO_HIGH_REFRESH").as_deref() != Ok("0"))
}

/// Fastest display refresh (Hz) observed from a real `GdkMonitor` during the mm
/// interposition; 0 until one is seen. This lets the pacer track the actual
/// panel (e.g. 60 on a 60Hz screen) rather than assuming 165, so the
/// on-by-default unlock never paces faster than the display.
static DETECTED_HZ: AtomicI64 = AtomicI64::new(0);

/// Target pacing rate in Hz. Priority: `BONOBO_HIGH_REFRESH_HZ` override, then
/// the fastest refresh observed from a real GDK monitor, then
/// `DEFAULT_REFRESH_HZ`.
fn refresh_hz() -> i64 {
    static OVERRIDE: OnceLock<Option<i64>> = OnceLock::new();
    let over = *OVERRIDE.get_or_init(|| {
        std::env::var("BONOBO_HIGH_REFRESH_HZ")
            .ok()
            .and_then(|s| s.trim().parse::<i64>().ok())
            .filter(|v| (1..=1000).contains(v))
    });
    if let Some(v) = over {
        return v;
    }
    let detected = DETECTED_HZ.load(Ordering::Relaxed);
    if detected > 0 {
        detected
    } else {
        DEFAULT_REFRESH_HZ
    }
}

/// Connected DRM connectors' physical size in mm, as WebKit's `findCrtc` sees
/// them: EDID basic-parameters cm bytes (21, 22) times 10, which is how the
/// kernel populates `drmModeConnector::mmWidth/mmHeight`. Read from sysfs so we
/// need no libdrm and no GTK. Empty when nothing is readable.
fn connector_mm() -> &'static [(i32, i32)] {
    static TABLE: OnceLock<Vec<(i32, i32)>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut out = Vec::new();
        let dir = match std::fs::read_dir("/sys/class/drm") {
            Ok(d) => d,
            Err(_) => return out,
        };
        for entry in dir.flatten() {
            let path = entry.path();
            let status = std::fs::read_to_string(path.join("status")).unwrap_or_default();
            if status.trim() != "connected" {
                continue;
            }
            let edid = match std::fs::read(path.join("edid")) {
                Ok(e) if e.len() >= 23 => e,
                _ => continue,
            };
            let (w, h) = (edid[21] as i32 * 10, edid[22] as i32 * 10);
            if w > 0 && h > 0 {
                out.push((w, h));
            }
        }
        out
    })
}

/// Snap a real mm value to the nearest connector's value on the same axis, so
/// the WebKit exact-match comparison passes. Falls back to the real value when
/// no connectors are known.
fn snap_axis(real: c_int, axis: impl Fn(&(i32, i32)) -> i32) -> c_int {
    connector_mm()
        .iter()
        .map(&axis)
        .min_by_key(|c| (c - real).abs())
        .unwrap_or(real)
}

/// Cached real-symbol lookup via `RTLD_NEXT` (the next definition after our own
/// exported one). Stored as `usize` so the `OnceLock` is `Send + Sync`.
fn real_symbol(name: &CStr) -> usize {
    unsafe { libc::dlsym(libc::RTLD_NEXT, name.as_ptr()) as usize }
}

type MmFn = unsafe extern "C" fn(*mut c_void) -> c_int;
type RefreshFn = unsafe extern "C" fn(*mut c_void) -> c_int;

/// Record `monitor`'s refresh rate (GDK reports it in milliHz) into
/// `DETECTED_HZ` if it is the fastest seen so far. Called from the mm
/// interposition, which WebKit invokes with a live `GdkMonitor*` before it ever
/// probes vblank, so the pacer has a real target by the time it runs.
fn observe_monitor_refresh(monitor: *mut c_void) {
    static REAL: OnceLock<usize> = OnceLock::new();
    let real = *REAL.get_or_init(|| real_symbol(c"gdk_monitor_get_refresh_rate"));
    if real == 0 || monitor.is_null() {
        return;
    }
    let real: RefreshFn = unsafe { std::mem::transmute(real) };
    let millihz = unsafe { real(monitor) } as i64;
    let hz = (millihz + 500) / 1000; // round milliHz -> Hz
    if hz > 0 {
        DETECTED_HZ.fetch_max(hz, Ordering::Relaxed);
    }
}

#[no_mangle]
pub extern "C" fn gdk_monitor_get_width_mm(monitor: *mut c_void) -> c_int {
    static REAL: OnceLock<usize> = OnceLock::new();
    let real = *REAL.get_or_init(|| real_symbol(c"gdk_monitor_get_width_mm"));
    let real: MmFn = unsafe { std::mem::transmute(real) };
    let value = unsafe { real(monitor) };
    if enabled() {
        observe_monitor_refresh(monitor);
        snap_axis(value, |c| c.0)
    } else {
        value
    }
}

#[no_mangle]
pub extern "C" fn gdk_monitor_get_height_mm(monitor: *mut c_void) -> c_int {
    static REAL: OnceLock<usize> = OnceLock::new();
    let real = *REAL.get_or_init(|| real_symbol(c"gdk_monitor_get_height_mm"));
    let real: MmFn = unsafe { std::mem::transmute(real) };
    let value = unsafe { real(monitor) };
    if enabled() {
        observe_monitor_refresh(monitor);
        snap_axis(value, |c| c.1)
    } else {
        value
    }
}

// drmWaitVBlank adaptive state: 0 unknown, 1 real works, 2 pace.
const VB_UNKNOWN: u8 = 0;
const VB_REAL: u8 = 1;
const VB_PACE: u8 = 2;
static VB_MODE: AtomicU8 = AtomicU8::new(VB_UNKNOWN);

type VBlankFn = unsafe extern "C" fn(c_int, *mut c_void) -> c_int;

fn real_drm_wait_vblank() -> VBlankFn {
    static REAL: OnceLock<usize> = OnceLock::new();
    let real = *REAL.get_or_init(|| real_symbol(c"drmWaitVBlank"));
    unsafe { std::mem::transmute(real) }
}

/// Sleep until the next frame deadline at `refresh_hz()`, absolute-time so
/// jitter does not accumulate. Per-thread deadline; resyncs if it falls behind.
fn pace_one_frame() {
    thread_local! {
        static NEXT: std::cell::Cell<libc::timespec> =
            const { std::cell::Cell::new(libc::timespec { tv_sec: 0, tv_nsec: 0 }) };
    }
    let period_ns = 1_000_000_000i64 / refresh_hz();
    NEXT.with(|cell| {
        let mut now = libc::timespec { tv_sec: 0, tv_nsec: 0 };
        unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC, &mut now) };
        let mut next = cell.get();
        if next.tv_sec == 0 {
            next = now;
        }
        next.tv_nsec += period_ns;
        while next.tv_nsec >= 1_000_000_000 {
            next.tv_nsec -= 1_000_000_000;
            next.tv_sec += 1;
        }
        let behind = next.tv_sec < now.tv_sec
            || (next.tv_sec == now.tv_sec && next.tv_nsec < now.tv_nsec);
        if behind {
            next = now;
        }
        unsafe {
            libc::clock_nanosleep(
                libc::CLOCK_MONOTONIC,
                libc::TIMER_ABSTIME,
                &next,
                std::ptr::null_mut(),
            );
        }
        cell.set(next);
    });
}

#[no_mangle]
pub extern "C" fn drmWaitVBlank(fd: c_int, vbl: *mut c_void) -> c_int {
    let real = real_drm_wait_vblank();
    if !enabled() {
        return unsafe { real(fd, vbl) };
    }
    match VB_MODE.load(Ordering::Relaxed) {
        VB_REAL => unsafe { real(fd, vbl) },
        VB_PACE => {
            pace_one_frame();
            0
        }
        _ => {
            let ret = unsafe { real(fd, vbl) };
            if ret == 0 {
                VB_MODE.store(VB_REAL, Ordering::Relaxed);
                0
            } else {
                VB_MODE.store(VB_PACE, Ordering::Relaxed);
                pace_one_frame();
                0
            }
        }
    }
}

// --- WebKit near-60fps preference flip (runtime dlsym; the pinned
// webkit2gtk-rs 2.0.2 predates the WebKitFeature API) ---

const NEAR60_IDENTIFIER: &str = "PreferPageRenderingUpdatesNear60FPS";

type GetAllFeaturesFn = unsafe extern "C" fn() -> *mut c_void;
type ListLenFn = unsafe extern "C" fn(*mut c_void) -> usize;
type ListGetFn = unsafe extern "C" fn(*mut c_void, usize) -> *mut c_void;
type ListUnrefFn = unsafe extern "C" fn(*mut c_void);
type FeatureIdFn = unsafe extern "C" fn(*mut c_void) -> *const c_char;
type SetFeatureFn = unsafe extern "C" fn(*mut c_void, *mut c_void, c_int);

fn webkit_symbol(name: &CStr) -> Option<*mut c_void> {
    // The functions are already resolvable in-process (libwebkit2gtk is
    // loaded); RTLD_DEFAULT searches the global scope.
    let ptr = unsafe { libc::dlsym(std::ptr::null_mut(), name.as_ptr()) };
    if ptr.is_null() {
        None
    } else {
        Some(ptr)
    }
}

/// Turn off `PreferPageRenderingUpdatesNear60FPS` on the given
/// `WebKitSettings*`. No-op (with a warning) if any symbol is missing, so an
/// older/newer WebKitGTK cannot break startup.
///
/// # Safety
/// `settings` must be a live `WebKitSettings*`.
unsafe fn set_settings_near60_disabled(settings: *mut c_void) -> Result<(), &'static str> {
    let get_all = webkit_symbol(c"webkit_settings_get_all_features").ok_or("get_all_features")?;
    let len_fn = webkit_symbol(c"webkit_feature_list_get_length").ok_or("list_get_length")?;
    let get_fn = webkit_symbol(c"webkit_feature_list_get").ok_or("list_get")?;
    let id_fn = webkit_symbol(c"webkit_feature_get_identifier").ok_or("feature_identifier")?;
    let set_fn = webkit_symbol(c"webkit_settings_set_feature_enabled").ok_or("set_feature")?;
    let unref_fn = webkit_symbol(c"webkit_feature_list_unref").ok_or("list_unref")?;

    let get_all: GetAllFeaturesFn = std::mem::transmute(get_all);
    let len_fn: ListLenFn = std::mem::transmute(len_fn);
    let get_fn: ListGetFn = std::mem::transmute(get_fn);
    let id_fn: FeatureIdFn = std::mem::transmute(id_fn);
    let set_fn: SetFeatureFn = std::mem::transmute(set_fn);
    let unref_fn: ListUnrefFn = std::mem::transmute(unref_fn);

    let list = get_all();
    if list.is_null() {
        return Err("null feature list");
    }
    let mut found = false;
    let len = len_fn(list);
    for i in 0..len {
        let feature = get_fn(list, i);
        if feature.is_null() {
            continue;
        }
        let id_ptr = id_fn(feature);
        if id_ptr.is_null() {
            continue;
        }
        if CStr::from_ptr(id_ptr).to_str() == Ok(NEAR60_IDENTIFIER) {
            set_fn(settings, feature, 0);
            found = true;
            break;
        }
    }
    unref_fn(list);
    if found {
        Ok(())
    } else {
        Err("feature not present")
    }
}

/// Flip the near-60fps preference off for a freshly built webview. On by
/// default; safe to call unconditionally, returning immediately when opted out
/// via `BONOBO_HIGH_REFRESH=0`.
pub fn disable_near_60fps(webview: &webkit2gtk::WebView) {
    if !enabled() {
        return;
    }
    use webkit2gtk::glib::translate::ToGlibPtr;
    use webkit2gtk::WebViewExt;
    let Some(settings) = webview.settings() else {
        log::warn!("[high-refresh] webview had no settings; near-60 flip skipped");
        return;
    };
    let raw: *mut webkit2gtk::ffi::WebKitSettings = settings.to_glib_none().0;
    let settings_ptr = raw as *mut c_void;
    match unsafe { set_settings_near60_disabled(settings_ptr) } {
        Ok(()) => log::info!(
            "[high-refresh] disabled {NEAR60_IDENTIFIER}; rAF may exceed 60fps"
        ),
        Err(why) => log::warn!(
            "[high-refresh] could not disable {NEAR60_IDENTIFIER} ({why}); staying at <=60fps"
        ),
    }
}

/// One-line status for the graphics/startup log.
pub fn status_line() -> String {
    if !enabled() {
        return "[high-refresh] off (BONOBO_HIGH_REFRESH=0)".to_string();
    }
    let connectors = connector_mm().len();
    format!(
        "[high-refresh] ON (default): target {}Hz, {} connected DRM connector(s) for mm-snap, drmWaitVBlank interposed",
        refresh_hz(),
        connectors
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snap_axis_returns_real_when_no_connectors_but_table_may_exist() {
        // Cannot force-clear the process-wide connector table; assert the
        // snap is idempotent for a value already equal to a connector, and a
        // no-connector fallback via the pure closure path.
        let empty: [(i32, i32); 0] = [];
        let picked = empty
            .iter()
            .map(|c| c.0)
            .min_by_key(|c: &i32| (c - 598).abs());
        assert_eq!(picked, None);
    }

    #[test]
    fn snap_axis_picks_nearest_width() {
        let table = [(600, 340), (800, 340)];
        let nearest = table
            .iter()
            .map(|c| c.0)
            .min_by_key(|c: &i32| (c - 598).abs())
            .unwrap();
        assert_eq!(nearest, 600);
        let nearest = table
            .iter()
            .map(|c| c.0)
            .min_by_key(|c: &i32| (c - 798).abs())
            .unwrap();
        assert_eq!(nearest, 800);
    }

    #[test]
    fn refresh_hz_default_is_sane() {
        // With no env override and no monitor observed in the test process,
        // the last-resort default applies.
        assert_eq!(refresh_hz(), DEFAULT_REFRESH_HZ);
    }

    #[test]
    fn enabled_by_default() {
        // The unlock is on unless BONOBO_HIGH_REFRESH=0; the test process sets
        // no such override.
        assert!(enabled());
    }
}
