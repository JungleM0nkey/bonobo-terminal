/**
 * /capture overlay — two-step picker for screenshot vs. recording, then
 * Left / Right / Full target. Replaces the legacy /screenshot, /record,
 * and /stop-record commands.
 *
 * Flow:
 *   1. Mode picker: "Screenshot" or "Record"
 *   2. Target picker (with a settings strip for screenshot mode): quality
 *      preset, format, "copy to clipboard" + "save to Screenshots" toggles
 *   3. For Screenshot: transition to 'capturing' stage (inline spinner
 *      surfaces while toBlob runs — addresses the post-flash UI freeze),
 *      then captureScreenshot(target.element, options) → server +/or
 *      clipboard → brief flash → toast → activate Screenshots tab if saved
 *   4. For Record: startRecording({ cropRect }) → overlay closes → RecordingHud
 *      shows floating stop button + timer
 *
 * The component lives inside FloatingWindowsHost so its lifecycle is tied
 * to the captureOverlayOpen flag in uiStore.
 */

import { useEffect, useMemo, useState } from "react";
import {
  IconCamera,
  IconVideo,
  IconArrowLeft,
  IconDeviceDesktop,
  IconLayoutSidebar,
  IconLayoutSidebarRight,
} from "@tabler/icons-react";
import { Loader, SquareToggle } from "@bonobo/ui";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { captureScreenshot, type CaptureOptions } from "../../services/screenshotService";
import {
  startRecording,
  isRecording,
  isRecordingSupported,
  recordingUnsupportedReason,
} from "../../services/recordingService";
import { resolveCaptureTarget, type CaptureTargetId } from "../../services/captureTargets";
import animClasses from "../../styles/animations.module.css";
import classes from "./CaptureOverlay.module.css";

type Mode = "screenshot" | "record";
type Stage = "mode" | "target" | "capturing";

interface FlashRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const QUALITY_ORDER = ["fast", "balanced", "best"] as const;

const TARGET_TILES: ReadonlyArray<{
  id: CaptureTargetId;
  label: string;
  hint: string;
  icon: typeof IconDeviceDesktop;
}> = [
  { id: "left", label: "Left Panel", hint: "Chat area", icon: IconLayoutSidebar },
  { id: "right", label: "Right Panel", hint: "Tabs + terminal", icon: IconLayoutSidebarRight },
  { id: "full", label: "Full Screen", hint: "Entire app", icon: IconDeviceDesktop },
];

export function CaptureOverlay() {
  const closeOverlay = useUIStore((s) => s.closeCaptureOverlay);
  const showToast = useUIStore((s) => s.showToast);
  const setActiveRightTab = useUIStore((s) => s.setActiveRightTab);
  const setRecording = useUIStore((s) => s.setRecording);
  const setRecordingStartTime = useUIStore((s) => s.setRecordingStartTime);

  const captureQuality = useSettingsStore((s) => s.captureQuality);
  const setCaptureQuality = useSettingsStore((s) => s.setCaptureQuality);
  const captureFormat = useSettingsStore((s) => s.captureFormat);
  const setCaptureFormat = useSettingsStore((s) => s.setCaptureFormat);
  const captureSaveServer = useSettingsStore((s) => s.captureSaveServer);
  const setCaptureSaveServer = useSettingsStore((s) => s.setCaptureSaveServer);
  const captureCopyClipboard = useSettingsStore((s) => s.captureCopyClipboard);
  const setCaptureCopyClipboard = useSettingsStore((s) => s.setCaptureCopyClipboard);

  const [mode, setMode] = useState<Mode | null>(null);
  const [stage, setStage] = useState<Stage>("mode");
  const [hoverTarget, setHoverTarget] = useState<CaptureTargetId | null>(null);
  const [flash, setFlash] = useState<FlashRect | null>(null);
  const [capturingLabel, setCapturingLabel] = useState<string>("");

  // Computed once per render — these are pure window/navigator probes.
  // Recording requires a secure context (https or localhost); when the
  // app is served from a plain-HTTP LAN IP, `navigator.mediaDevices` is
  // entirely absent, so we surface this as a disabled tile instead of
  // letting the user click into a TypeError.
  const recordingSupported = isRecordingSupported();
  const recordingDisabledReason = recordingSupported ? null : recordingUnsupportedReason();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Ignore Escape during capture — the work is in flight and
      // closing here would leave a half-pending toBlob doing nothing useful.
      if (e.key === "Escape" && stage !== "capturing") {
        e.stopPropagation();
        closeOverlay();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [closeOverlay, stage]);

  const previewRect = useMemo(() => {
    if (!hoverTarget || hoverTarget === "full") return null;
    const t = resolveCaptureTarget(hoverTarget);
    return t?.rect ?? null;
  }, [hoverTarget]);

  // Disable target tiles when the user has turned off BOTH destinations —
  // there's no sink for the bytes, so the capture would be a no-op.
  const noDestination = !captureSaveServer && !captureCopyClipboard;

  function handleMode(next: Mode) {
    setMode(next);
    setStage("target");
  }

  function handleBack() {
    setMode(null);
    setHoverTarget(null);
    setStage("mode");
  }

  async function handleTarget(targetId: CaptureTargetId) {
    const target = resolveCaptureTarget(targetId);
    if (!target) {
      showToast("Capture target not found");
      return;
    }

    if (mode === "screenshot") {
      if (noDestination) {
        showToast("Enable clipboard or server save first");
        return;
      }

      // Render the flash element synchronously inside the click handler
      // so React paints it on the next frame, before toBlob blocks. The
      // flash carries data-screenshot-hide (see the <div> at the bottom
      // of this component) so html-to-image filters it out of the PNG.
      const rect = target.rect;
      setFlash({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });

      // Transition to capturing stage so the user sees inline progress
      // during the (often >300ms) synchronous DOM-clone phase. Also
      // suppresses the target-stage settings strip from re-rendering
      // while toBlob is mid-flight.
      setCapturingLabel(target.label);
      setStage("capturing");

      const captureOptions: CaptureOptions = {
        quality: captureQuality,
        format: captureFormat,
        saveServer: captureSaveServer,
        copyClipboard: captureCopyClipboard,
      };

      // Yield two frames so React commits the 'capturing' stage AND the
      // flash element before the synchronous DOM-clone phase of toBlob
      // starts blocking the main thread. Without this, the user sees a
      // dead UI for the duration of the clone — even though we set
      // state synchronously, the paint hasn't happened yet.
      await new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );

      try {
        const result = await captureScreenshot(target.element, captureOptions);

        // Toast wording reflects the actual sinks that ran.
        const sinks: string[] = [];
        if (result.savedServer && result.entry) sinks.push("saved");
        if (result.clipboard === "copied") sinks.push("copied to clipboard");
        const sinkPhrase = sinks.length ? sinks.join(" + ") : "captured";
        const clipboardFailNote = result.clipboard === "failed" ? " (clipboard copy failed)" : "";
        showToast(`${target.label} ${sinkPhrase}${clipboardFailNote}`);

        const ui = useUIStore.getState();
        if (result.savedServer && result.entry) {
          if (useSettingsStore.getState().isTabVisible("screenshots")) {
            setActiveRightTab("screenshots");
          }
          ui.signalScreenshotsRefresh();
          ui.highlightScreenshot(result.entry.id);
        }
        // Close after the flash animation completes (350ms).
        window.setTimeout(() => closeOverlay(), 380);
      } catch (err) {
        const e = err as { name?: string; message?: string };
        console.error("[capture] screenshot failed", {
          name: e?.name,
          message: e?.message,
          target: target.id,
          err,
        });
        showToast(
          `Failed to capture screenshot: ${e?.name ?? "Error"}${e?.message ? ` — ${e.message}` : ""}`,
        );
        closeOverlay();
      }
      return;
    }

    if (mode === "record") {
      if (isRecording()) {
        showToast("Already recording");
        closeOverlay();
        return;
      }
      // Snapshot the rect now — the overlay's own backdrop has no effect on
      // measurements since the panel elements live underneath.
      const cropRect = targetId === "full" ? undefined : target.rect;
      // Close the overlay BEFORE awaiting the picker so the user's view of
      // the app isn't obscured while the OS-level picker is up. RecordingHud
      // takes over once the stream is live.
      closeOverlay();
      try {
        // `onStop` fires both for HUD-driven stops AND the browser's
        // "Stop sharing" button. Clearing the store here keeps the HUD
        // from getting stuck when the user takes the second path.
        await startRecording({
          cropRect,
          cropLabel: target.label,
          onStop: (filename) => {
            const ui = useUIStore.getState();
            ui.setRecording(false);
            ui.setRecordingStartTime(null);
            if (filename) ui.showToast(`Recording saved: ${filename}`);
          },
        });
        setRecording(true);
        setRecordingStartTime(Date.now());
        showToast(`Recording ${target.label.toLowerCase()}`);
      } catch (err) {
        setRecording(false);
        setRecordingStartTime(null);
        // Diagnostic dump — see /tmp note. The toast was previously showing
        // "Recording failed: undefined" without any clue about err's shape;
        // this captures the constructor + key fields so the failure site
        // can be identified from a single repro.
        console.error("[capture] recording start failed", {
          name: (err as { name?: unknown })?.name,
          message: (err as { message?: unknown })?.message,
          constructor: (err as { constructor?: { name?: string } })?.constructor?.name,
          isError: err instanceof Error,
          isDOMException: err instanceof DOMException,
          stack: (err as { stack?: string })?.stack?.split("\n").slice(0, 6).join("\n"),
          target: target.id,
          cropRect: target.rect,
          raw: err,
        });
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          showToast("Screen recording permission was denied");
        } else {
          const msg = extractErrorMessage(err, "Failed to start");
          showToast(`Recording failed: ${msg}`);
        }
      }
    }
  }

  function handleBackdropClick(e: React.MouseEvent) {
    // Backdrop click closes; clicks on the card stop propagation. During
    // capture, ignore — the work is in flight.
    if (e.target === e.currentTarget && stage !== "capturing") {
      closeOverlay();
    }
  }

  return (
    <>
      <div
        className={`${classes.root} ${animClasses.fadeIn}`}
        onClick={handleBackdropClick}
        role="dialog"
        aria-modal="false"
        aria-label="Capture"
        data-screenshot-hide=""
      >
        <div className={classes.card} onClick={(e) => e.stopPropagation()}>

          {stage === "mode" && (
            <div className={classes.tiles}>
              <button className={classes.tile} onClick={() => handleMode("screenshot")}>
                <span className={classes.tileIcon}>
                  <IconCamera size={22} />
                </span>
                <span className={classes.tileLabel}>Screenshot</span>
                <span className={classes.tileHint}>PNG or JPEG</span>
              </button>
              <button
                className={classes.tile}
                onClick={() => handleMode("record")}
                disabled={!recordingSupported}
                title={recordingDisabledReason ?? undefined}
              >
                <span className={classes.tileIcon}>
                  <IconVideo size={22} />
                </span>
                <span className={classes.tileLabel}>Record</span>
                <span className={classes.tileHint}>
                  {recordingSupported ? "WebM video" : "Run dev:https"}
                </span>
              </button>
            </div>
          )}

          {stage === "target" && (
            <>
              {mode === "screenshot" && (
                <div className={classes.settings}>
                  <div className={classes.settingsRow}>
                    <span className={classes.settingsLabel}>Quality</span>
                    <div className={classes.sliderWrap}>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={1}
                        value={QUALITY_ORDER.indexOf(captureQuality)}
                        onChange={(e) => setCaptureQuality(QUALITY_ORDER[Number(e.currentTarget.value)])}
                        className={classes.slider}
                        aria-label="Quality"
                        aria-valuetext={captureQuality}
                        list="capture-quality-ticks"
                      />
                      <datalist id="capture-quality-ticks">
                        <option value="0" />
                        <option value="1" />
                        <option value="2" />
                      </datalist>
                      <span className={classes.sliderValue}>
                        {captureQuality === "fast" ? "Fast" : captureQuality === "balanced" ? "Balanced" : "Best"}
                      </span>
                    </div>
                  </div>
                  <div className={classes.settingsRow}>
                    <span className={classes.settingsLabel}>Format</span>
                    <div className={classes.segmented} role="radiogroup" aria-label="Format">
                      {(["png", "jpeg"] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          role="radio"
                          aria-checked={captureFormat === f}
                          className={`${classes.segment} ${captureFormat === f ? classes.segmentActive : ""}`}
                          onClick={() => setCaptureFormat(f)}
                        >
                          {f.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className={classes.settingsSwitches}>
                    <label className={classes.toggleRow}>
                      <SquareToggle
                        checked={captureCopyClipboard}
                        onChange={(e) => setCaptureCopyClipboard(e.currentTarget.checked)}
                        size="sm"
                        aria-label="Copy to clipboard"
                      />
                      <span>Copy to clipboard</span>
                    </label>
                    <label className={classes.toggleRow}>
                      <SquareToggle
                        checked={captureSaveServer}
                        onChange={(e) => setCaptureSaveServer(e.currentTarget.checked)}
                        size="sm"
                        aria-label="Save to Screenshots"
                      />
                      <span>Save to Screenshots</span>
                    </label>
                  </div>
                  {noDestination && (
                    <p className={classes.warning}>
                      Enable at least one destination to capture.
                    </p>
                  )}
                </div>
              )}
              <div className={classes.tilesThree}>
                {TARGET_TILES.map((t) => {
                  const Icon = t.icon;
                  const disabled = mode === "screenshot" && noDestination;
                  return (
                    <button
                      key={t.id}
                      className={classes.tile}
                      onClick={() => handleTarget(t.id)}
                      onMouseEnter={() => setHoverTarget(t.id)}
                      onMouseLeave={() => setHoverTarget(null)}
                      disabled={disabled}
                    >
                      <span className={classes.tileIcon}>
                        <Icon size={20} />
                      </span>
                      <span className={classes.tileLabel}>{t.label}</span>
                      <span className={classes.tileHint}>{t.hint}</span>
                    </button>
                  );
                })}
              </div>
              <button className={classes.back} onClick={handleBack}>
                <IconArrowLeft size={14} /> Back
              </button>
            </>
          )}

          {stage === "capturing" && (
            <div className={classes.busy} role="status" aria-live="polite">
              <Loader size="sm" />
              <span>Rendering {capturingLabel}…</span>
            </div>
          )}
        </div>
      </div>

      {previewRect && stage === "target" && (
        <div
          className={`${classes.previewOutline} ${animClasses.fadeIn}`}
          style={{
            top: previewRect.top,
            left: previewRect.left,
            width: previewRect.width,
            height: previewRect.height,
          }}
          data-screenshot-hide=""
          aria-hidden="true"
        />
      )}

      {flash && (
        <div
          className={classes.flash}
          style={{
            top: flash.top,
            left: flash.left,
            width: flash.width,
            height: flash.height,
          }}
          data-screenshot-hide=""
          aria-hidden="true"
        />
      )}
    </>
  );
}

/** Best-effort error → user-facing string. Never returns the literal "undefined".
 *  Prefers err.message, then err.name (for DOMException-style errors with an
 *  empty message), then a constructor-name hint, finally a generic fallback. */
function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    if (err.message && err.message !== "undefined") return err.message;
    if (err.name) return err.name;
  }
  if (err && typeof err === "object") {
    const ctor = (err as { constructor?: { name?: string } }).constructor?.name;
    if (ctor && ctor !== "Object") return ctor;
  }
  if (typeof err === "string" && err.length > 0) return err;
  return fallback;
}
