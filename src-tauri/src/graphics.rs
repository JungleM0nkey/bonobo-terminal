//! Adaptive WebKitGTK rendering configuration for the Linux desktop shell.
//!
//! The WebKitGTK DMABUF renderer historically produced blank/white windows on
//! NVIDIA's proprietary driver (a GBM buffer-format mismatch). We keep the
//! zero-copy fast path enabled for Intel / AMD / nouveau (never affected) and,
//! on NVIDIA proprietary, gate it on the driver major version: recent drivers
//! resolve the incompatibility even though upstream WebKitGTK marked it WONTFIX
//! (the fix is driver-side). Verified working on driver 595.58.03 + a Blackwell
//! card + WebKitGTK 2.52.x + KDE Wayland; below the safe threshold we keep
//! DMABUF disabled, the historical safe default. `BONOBO_FORCE_DMABUF=1|0`
//! overrides the decision entirely; `BONOBO_NVIDIA_DMABUF_MIN_DRIVER` tunes the
//! threshold without recompiling.
//!
//! EVIDENCE CAVEAT: only 595.58.03 on a Blackwell GPU has been measured. The
//! true first-fixed driver version, and whether the fix depends on GPU
//! architecture, are not established — validate on older/other NVIDIA hardware
//! before trusting the auto-enable path in the field.
//!
//! Separately, Ubuntu/Debian's webkit2gtk carries `disable-dmabuf-nvidia.patch`,
//! which force-disables the DMABuf renderer on NVIDIA proprietary regardless of
//! the env above — cascading into hardware-acceleration-policy `never` and full
//! CPU rasterization (measured 2026-07-10: 49 percent web-process CPU under
//! animation, unstable frame times). The patch's escape hatch is
//! `WEBKIT_FORCE_DMABUF_RENDERER=1`; it must be paired with upstream's
//! `WEBKIT_DMABUF_RENDERER_FORCE_SHM=1` because the hardware dmabuf transport
//! crashes the window with Wayland protocol error 71 on NVIDIA + KWin, while
//! SHM transport is stable and still gives GPU-composited rendering plus Skia
//! GPU raster (web-process CPU 12.5 percent on the same workload). On distros
//! without the patch the force var is unread (harmless) and forcing SHM on
//! NVIDIA is the safe transport anyway. `BONOBO_WEBKIT_GPU_RASTER=1|0` forces
//! the pair on or off. See docs/reference/desktop-wayland.md.

use std::sync::OnceLock;

static RENDERING_LOG: OnceLock<Vec<String>> = OnceLock::new();

/// Which GPU class the DMABUF decision keys off of.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GpuVendor {
    /// NVIDIA's proprietary driver (detected via /proc/driver/nvidia).
    NvidiaProprietary,
    /// Intel, AMD, nouveau, software, or anything else DMABUF-safe.
    Other,
}

/// Detect the GPU class using an injected path-existence predicate so tests
/// don't depend on the host's actual GPU.
pub fn detect_gpu_vendor_with(path_exists: impl Fn(&str) -> bool) -> GpuVendor {
    if path_exists("/proc/driver/nvidia/version") || path_exists("/dev/nvidia0") {
        GpuVendor::NvidiaProprietary
    } else {
        GpuVendor::Other
    }
}

/// Production detection: probe the real filesystem.
pub fn detect_gpu_vendor() -> GpuVendor {
    detect_gpu_vendor_with(|p| std::path::Path::new(p).exists())
}

/// One environment-variable change the app wants to make at startup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvDecision {
    pub var: &'static str,
    pub value: String,
    pub reason: String,
}

/// NVIDIA proprietary driver major version at/above which WebKitGTK's DMABUF
/// renderer is treated as safe (the GBM incompatibility is resolved driver-side).
/// Below this, DMABUF stays disabled — the historical safe default. See the
/// module-level EVIDENCE CAVEAT: only 595.58.03 on a Blackwell GPU is measured,
/// so the true first-fixed version may be lower.
pub const DMABUF_SAFE_NVIDIA_DRIVER_MAJOR: u32 = 595;

/// Compute the WebKitGTK rendering env changes for a given GPU. Pure: no env or
/// filesystem access. On NVIDIA proprietary, DMABUF is disabled unless the
/// driver major version is known AND >= `min_safe_driver`; an unknown driver
/// version stays on the safe (disabled) path. `force_dmabuf` (BONOBO_FORCE_DMABUF)
/// overrides the whole decision in either direction.
/// `gpu_raster` (BONOBO_WEBKIT_GPU_RASTER) controls the Ubuntu-patch escape
/// pair (`WEBKIT_FORCE_DMABUF_RENDERER` + `WEBKIT_DMABUF_RENDERER_FORCE_SHM`):
/// `Some(true)` always emits it, `Some(false)` never does, and `None` emits it
/// exactly when the GPU is NVIDIA proprietary and DMABUF stayed enabled.
pub fn plan_rendering_env(
    vendor: GpuVendor,
    nvidia_driver_major: Option<u32>,
    min_safe_driver: u32,
    force_dmabuf: Option<bool>,
    gpu_raster: Option<bool>,
) -> Vec<EnvDecision> {
    let nvidia_needs_disable = vendor == GpuVendor::NvidiaProprietary
        && match nvidia_driver_major {
            Some(major) => major < min_safe_driver,
            None => true,
        };

    let disable_dmabuf = match force_dmabuf {
        Some(true) => false,
        Some(false) => true,
        None => nvidia_needs_disable,
    };

    let mut decisions = Vec::new();
    if disable_dmabuf {
        let reason = match force_dmabuf {
            Some(false) => "forced off via BONOBO_FORCE_DMABUF=0".to_string(),
            _ => match nvidia_driver_major {
                Some(major) => format!(
                    "NVIDIA proprietary driver {major} < {min_safe_driver}: WebKitGTK GBM/DMABUF incompatibility"
                ),
                None => {
                    "NVIDIA proprietary driver (version unknown): WebKitGTK GBM/DMABUF incompatibility"
                        .to_string()
                }
            },
        };
        decisions.push(EnvDecision {
            var: "WEBKIT_DISABLE_DMABUF_RENDERER",
            value: "1".to_string(),
            reason,
        });
    }

    let emit_gpu_raster_pair = match gpu_raster {
        Some(v) => v,
        None => vendor == GpuVendor::NvidiaProprietary && !disable_dmabuf,
    };
    if emit_gpu_raster_pair {
        let reason = match gpu_raster {
            Some(true) => "forced on via BONOBO_WEBKIT_GPU_RASTER=1".to_string(),
            _ => "NVIDIA proprietary: bypass distro disable-dmabuf-nvidia.patch so compositing + Skia GPU raster engage"
                .to_string(),
        };
        decisions.push(EnvDecision {
            var: "WEBKIT_FORCE_DMABUF_RENDERER",
            value: "1".to_string(),
            reason: reason.clone(),
        });
        decisions.push(EnvDecision {
            var: "WEBKIT_DMABUF_RENDERER_FORCE_SHM",
            value: "1".to_string(),
            reason: format!(
                "{reason}; SHM transport required (hardware dmabuf import crashes with Wayland protocol error 71)"
            ),
        });
    }
    decisions
}

/// Parse the BONOBO_FORCE_DMABUF environment variable override. Pure: takes
/// the raw string value (if any) rather than reading the environment itself.
pub fn parse_force_dmabuf(raw: Option<&str>) -> Option<bool> {
    match raw {
        Some("1") | Some("true") | Some("TRUE") => Some(true),
        Some("0") | Some("false") | Some("FALSE") => Some(false),
        _ => None,
    }
}

/// Parse the NVIDIA driver major version from the contents of
/// /proc/driver/nvidia/version. Pure: takes the file contents. Only the first
/// line (the `NVRM version:` line) is scanned, so the file's later `GCC
/// version:` line cannot be mistaken for the driver version. Returns None if no
/// `<digits>.<digits>...` version token is present.
pub fn parse_nvidia_driver_major(contents: &str) -> Option<u32> {
    let first = contents.lines().next().unwrap_or("");
    let all_digits = |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit());
    for tok in first.split_whitespace() {
        let mut parts = tok.split('.');
        let a = parts.next().unwrap_or("");
        let b = parts.next().unwrap_or("");
        if all_digits(a) && all_digits(b) {
            if let Ok(major) = a.parse::<u32>() {
                return Some(major);
            }
        }
    }
    None
}

/// Parse the BONOBO_NVIDIA_DMABUF_MIN_DRIVER override. Pure. Returns None for an
/// absent or non-numeric value so the caller falls back to the compiled default.
pub fn parse_min_driver_override(raw: Option<&str>) -> Option<u32> {
    raw.and_then(|s| s.trim().parse::<u32>().ok())
}

/// Read the NVIDIA driver major version from the live /proc file (None if the
/// file is absent or unparseable).
fn read_nvidia_driver_major() -> Option<u32> {
    std::fs::read_to_string("/proc/driver/nvidia/version")
        .ok()
        .and_then(|c| parse_nvidia_driver_major(&c))
}

/// Detect the GPU, apply the adaptive WebKitGTK rendering env, and record a
/// human-readable decision log. Call once at the very top of `main()`, before
/// any thread spawns or the webview initializes.
pub fn configure_webkit_rendering() {
    let vendor = detect_gpu_vendor();
    let nvidia_driver_major = match vendor {
        GpuVendor::NvidiaProprietary => read_nvidia_driver_major(),
        GpuVendor::Other => None,
    };
    let min_safe_driver =
        parse_min_driver_override(std::env::var("BONOBO_NVIDIA_DMABUF_MIN_DRIVER").ok().as_deref())
            .unwrap_or(DMABUF_SAFE_NVIDIA_DRIVER_MAJOR);
    let force = parse_force_dmabuf(std::env::var("BONOBO_FORCE_DMABUF").ok().as_deref());
    let gpu_raster = parse_force_dmabuf(std::env::var("BONOBO_WEBKIT_GPU_RASTER").ok().as_deref());
    let decisions =
        plan_rendering_env(vendor, nvidia_driver_major, min_safe_driver, force, gpu_raster);

    let mut log_lines = vec![format!("gpu vendor detected: {vendor:?}")];
    if vendor == GpuVendor::NvidiaProprietary {
        log_lines.push(format!(
            "nvidia driver major: {} (dmabuf-safe threshold {min_safe_driver})",
            nvidia_driver_major
                .map(|m| m.to_string())
                .unwrap_or_else(|| "unknown".to_string())
        ));
    }
    for d in &decisions {
        if std::env::var_os(d.var).is_some() {
            log_lines.push(format!(
                "{}: left as user-set value (app wanted {}={}: {})",
                d.var, d.var, d.value, d.reason
            ));
        } else {
            // SAFETY: called at the very top of main() before any threads
            // spawn or the webview boots. Matches main.rs's existing style.
            unsafe {
                std::env::set_var(d.var, &d.value);
            }
            log_lines.push(format!("{}={} ({})", d.var, d.value, d.reason));
        }
    }
    if !decisions
        .iter()
        .any(|d| d.var == "WEBKIT_DISABLE_DMABUF_RENDERER")
    {
        match std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER") {
            Some(v) => log_lines.push(format!(
                "no app disable decision; WEBKIT_DISABLE_DMABUF_RENDERER already set to {:?} by the caller (DMABUF disabled by inherited env)",
                v.to_string_lossy()
            )),
            None => log_lines
                .push("DMABUF renderer left enabled (no disable decision, env unset)".to_string()),
        }
    }

    log_lines.extend(describe_render_env(|k| std::env::var(k).ok()));

    // The tauri-plugin-log logger is registered later in run()'s setup(), so
    // emit an immediate stderr breadcrumb here; setup() re-logs via rendering_log().
    for line in &log_lines {
        eprintln!("[graphics] {line}");
    }
    let _ = RENDERING_LOG.set(log_lines);
}

/// Diagnostic snapshot of the rendering-relevant environment for the startup
/// decision log. Pure: uses the injected `get` lookup so it is testable without
/// touching the real environment. `get` should return the env var value if set.
pub fn describe_render_env(get: impl Fn(&str) -> Option<String>) -> Vec<String> {
    let session = get("XDG_SESSION_TYPE").unwrap_or_else(|| "unknown".to_string());
    let wayland = if get("WAYLAND_DISPLAY").is_some() {
        "present"
    } else {
        "absent"
    };
    let x11 = if get("DISPLAY").is_some() {
        "present"
    } else {
        "absent"
    };
    let mut lines = vec![format!(
        "session: XDG_SESSION_TYPE={session}, WAYLAND_DISPLAY={wayland}, DISPLAY={x11}"
    )];
    for var in [
        "WEBKIT_DISABLE_DMABUF_RENDERER",
        "WEBKIT_FORCE_DMABUF_RENDERER",
        "WEBKIT_DMABUF_RENDERER_FORCE_SHM",
        "WEBKIT_DISABLE_COMPOSITING_MODE",
        "GDK_BACKEND",
        "__NV_DISABLE_EXPLICIT_SYNC",
    ] {
        match get(var) {
            Some(v) => lines.push(format!("env {var}={v}")),
            None => lines.push(format!("env {var}=(unset)")),
        }
    }
    lines
}

/// The decision log recorded by `configure_webkit_rendering`, for re-emitting
/// through the real logger once it exists. Empty if that function has not run.
pub fn rendering_log() -> &'static [String] {
    RENDERING_LOG.get().map(Vec::as_slice).unwrap_or(&[])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_nvidia_when_proc_marker_present() {
        let vendor = detect_gpu_vendor_with(|p| p == "/proc/driver/nvidia/version");
        assert_eq!(vendor, GpuVendor::NvidiaProprietary);
    }

    #[test]
    fn detects_nvidia_when_only_dev_node_present() {
        let vendor = detect_gpu_vendor_with(|p| p == "/dev/nvidia0");
        assert_eq!(vendor, GpuVendor::NvidiaProprietary);
    }

    #[test]
    fn detects_other_when_no_nvidia_markers() {
        let vendor = detect_gpu_vendor_with(|_| false);
        assert_eq!(vendor, GpuVendor::Other);
    }

    const T: u32 = DMABUF_SAFE_NVIDIA_DRIVER_MAJOR;

    fn decision<'a>(plan: &'a [EnvDecision], var: &str) -> Option<&'a EnvDecision> {
        plan.iter().find(|d| d.var == var)
    }

    fn assert_gpu_raster_pair(plan: &[EnvDecision]) {
        let force = decision(plan, "WEBKIT_FORCE_DMABUF_RENDERER").expect("force decision");
        assert_eq!(force.value, "1");
        let shm = decision(plan, "WEBKIT_DMABUF_RENDERER_FORCE_SHM").expect("shm decision");
        assert_eq!(shm.value, "1");
        assert!(shm.reason.contains("protocol error 71"));
    }

    fn assert_no_gpu_raster_pair(plan: &[EnvDecision]) {
        assert!(decision(plan, "WEBKIT_FORCE_DMABUF_RENDERER").is_none());
        assert!(decision(plan, "WEBKIT_DMABUF_RENDERER_FORCE_SHM").is_none());
    }

    #[test]
    fn nvidia_unknown_driver_disables_dmabuf() {
        let plan = plan_rendering_env(GpuVendor::NvidiaProprietary, None, T, None, None);
        assert_eq!(plan.len(), 1);
        assert_eq!(plan[0].var, "WEBKIT_DISABLE_DMABUF_RENDERER");
        assert_eq!(plan[0].value, "1");
        assert!(plan[0].reason.contains("unknown"));
    }

    #[test]
    fn nvidia_old_driver_disables_dmabuf_and_omits_gpu_raster_pair() {
        let plan = plan_rendering_env(GpuVendor::NvidiaProprietary, Some(560), T, None, None);
        assert_eq!(plan.len(), 1);
        assert!(plan[0].reason.contains("560"));
        assert_no_gpu_raster_pair(&plan);
    }

    #[test]
    fn nvidia_safe_and_newer_drivers_keep_dmabuf_and_emit_gpu_raster_pair() {
        for driver in [T, T + 5] {
            let plan =
                plan_rendering_env(GpuVendor::NvidiaProprietary, Some(driver), T, None, None);
            assert!(decision(&plan, "WEBKIT_DISABLE_DMABUF_RENDERER").is_none());
            assert_gpu_raster_pair(&plan);
        }
    }

    #[test]
    fn other_gpu_default_leaves_dmabuf_enabled_without_gpu_raster_pair() {
        let plan = plan_rendering_env(GpuVendor::Other, None, T, None, None);
        assert!(plan.is_empty());
    }

    #[test]
    fn force_on_overrides_old_nvidia_driver_and_emits_gpu_raster_pair() {
        let plan = plan_rendering_env(GpuVendor::NvidiaProprietary, Some(400), T, Some(true), None);
        assert!(decision(&plan, "WEBKIT_DISABLE_DMABUF_RENDERER").is_none());
        assert_gpu_raster_pair(&plan);
    }

    #[test]
    fn force_off_disables_even_on_safe_nvidia_driver() {
        let plan =
            plan_rendering_env(GpuVendor::NvidiaProprietary, Some(T + 5), T, Some(false), None);
        assert_eq!(plan.len(), 1);
        assert!(plan[0].reason.contains("BONOBO_FORCE_DMABUF"));
        assert_no_gpu_raster_pair(&plan);
    }

    #[test]
    fn force_off_disables_on_non_nvidia() {
        let plan = plan_rendering_env(GpuVendor::Other, None, T, Some(false), None);
        assert_eq!(plan.len(), 1);
        assert_eq!(plan[0].var, "WEBKIT_DISABLE_DMABUF_RENDERER");
        assert_eq!(plan[0].value, "1");
        assert!(plan[0].reason.contains("BONOBO_FORCE_DMABUF"));
    }

    #[test]
    fn gpu_raster_off_suppresses_pair_on_safe_nvidia() {
        let plan =
            plan_rendering_env(GpuVendor::NvidiaProprietary, Some(T), T, None, Some(false));
        assert!(plan.is_empty());
    }

    #[test]
    fn gpu_raster_on_forces_pair_even_on_other_gpu() {
        let plan = plan_rendering_env(GpuVendor::Other, None, T, None, Some(true));
        assert_gpu_raster_pair(&plan);
        let force = decision(&plan, "WEBKIT_FORCE_DMABUF_RENDERER").unwrap();
        assert!(force.reason.contains("BONOBO_WEBKIT_GPU_RASTER"));
    }

    #[test]
    fn gpu_raster_on_keeps_old_driver_disable_decision() {
        // Contradictory combination: the disable var wins inside WebKit, but we
        // honor both explicit knobs rather than second-guessing the operator.
        let plan =
            plan_rendering_env(GpuVendor::NvidiaProprietary, Some(400), T, None, Some(true));
        assert!(decision(&plan, "WEBKIT_DISABLE_DMABUF_RENDERER").is_some());
        assert_gpu_raster_pair(&plan);
    }

    #[test]
    fn parses_driver_major_from_proc_version() {
        let contents = "NVRM version: NVIDIA UNIX x86_64 Kernel Module  595.58.03  Mon Apr  1 00:00:00 UTC 2026\nGCC version:  gcc version 13.2.0 (Ubuntu)\n";
        assert_eq!(parse_nvidia_driver_major(contents), Some(595));
    }

    #[test]
    fn parses_driver_major_two_part_version() {
        let contents = "NVRM version: NVIDIA UNIX x86_64 Kernel Module  550.144  ...\n";
        assert_eq!(parse_nvidia_driver_major(contents), Some(550));
    }

    #[test]
    fn driver_major_none_when_no_version_token() {
        assert_eq!(parse_nvidia_driver_major(""), None);
        assert_eq!(parse_nvidia_driver_major("no version here\n"), None);
    }

    #[test]
    fn parses_min_driver_override() {
        assert_eq!(parse_min_driver_override(Some("560")), Some(560));
        assert_eq!(parse_min_driver_override(Some("  570 ")), Some(570));
        assert_eq!(parse_min_driver_override(Some("nope")), None);
        assert_eq!(parse_min_driver_override(Some("")), None);
        assert_eq!(parse_min_driver_override(None), None);
    }

    #[test]
    fn parses_truthy_force_values() {
        assert_eq!(parse_force_dmabuf(Some("1")), Some(true));
        assert_eq!(parse_force_dmabuf(Some("true")), Some(true));
        assert_eq!(parse_force_dmabuf(Some("TRUE")), Some(true));
    }

    #[test]
    fn parses_falsy_force_values() {
        assert_eq!(parse_force_dmabuf(Some("0")), Some(false));
        assert_eq!(parse_force_dmabuf(Some("false")), Some(false));
        assert_eq!(parse_force_dmabuf(Some("FALSE")), Some(false));
    }

    #[test]
    fn unrecognized_and_absent_values_are_none() {
        assert_eq!(parse_force_dmabuf(Some("yes")), None);
        assert_eq!(parse_force_dmabuf(Some("")), None);
        assert_eq!(parse_force_dmabuf(None), None);
    }

    #[test]
    fn describe_render_env_reports_session_and_unset_vars() {
        let lines = describe_render_env(|_| None);
        assert!(lines.iter().any(|l| l.contains("session:")
            && l.contains("XDG_SESSION_TYPE=unknown")
            && l.contains("WAYLAND_DISPLAY=absent")
            && l.contains("DISPLAY=absent")));
        assert!(lines.iter().any(|l| l == "env WEBKIT_DISABLE_DMABUF_RENDERER=(unset)"));
        assert!(lines.iter().any(|l| l == "env __NV_DISABLE_EXPLICIT_SYNC=(unset)"));
    }

    #[test]
    fn describe_render_env_reports_set_values_and_presence() {
        let get = |k: &str| -> Option<String> {
            match k {
                "XDG_SESSION_TYPE" => Some("wayland".to_string()),
                "WAYLAND_DISPLAY" => Some("wayland-0".to_string()),
                "WEBKIT_DISABLE_DMABUF_RENDERER" => Some("1".to_string()),
                _ => None,
            }
        };
        let lines = describe_render_env(get);
        assert!(lines.iter().any(|l| l.contains("XDG_SESSION_TYPE=wayland")
            && l.contains("WAYLAND_DISPLAY=present")
            && l.contains("DISPLAY=absent")));
        assert!(lines.iter().any(|l| l == "env WEBKIT_DISABLE_DMABUF_RENDERER=1"));
        assert!(lines.iter().any(|l| l == "env GDK_BACKEND=(unset)"));
    }
}
