/**
 * /capture overlay — two-step picker for screenshot vs. recording, then
 * Left / Right / Full target. Replaces the legacy /screenshot, /record,
 * and /stop-record commands.
 *
 * Flow:
 *   1. Mode picker: "Screenshot" or "Record"
 *   2. Target picker: "Left Panel" / "Right Panel" / "Full Screen"
 *   3. For Screenshot: captureScreenshot(target.element) → server + clipboard
 *      → brief flash over the captured rect → toast → activate Screenshots tab
 *   4. For Record: startRecording({ cropRect }) → overlay closes → RecordingHud
 *      shows floating stop button + timer
 *
 * The component lives inside FloatingWindowsHost so its lifecycle is tied
 * to the captureOverlayOpen flag in uiStore.
 */

import { useEffect, useMemo, useState } from "react";
import { IconCamera, IconVideo, IconArrowLeft, IconX, IconDeviceDesktop, IconLayoutSidebar, IconLayoutSidebarRight } from "@tabler/icons-react";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { captureScreenshot } from "../../services/screenshotService";
import { startRecording, isRecording } from "../../services/recordingService";
import { resolveCaptureTarget, type CaptureTargetId } from "../../services/captureTargets";
import animClasses from "../../styles/animations.module.css";
import classes from "./CaptureOverlay.module.css";

type Mode = "screenshot" | "record";
type Stage = "mode" | "target";

interface FlashRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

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

  const [mode, setMode] = useState<Mode | null>(null);
  const [stage, setStage] = useState<Stage>("mode");
  const [hoverTarget, setHoverTarget] = useState<CaptureTargetId | null>(null);
  const [flash, setFlash] = useState<FlashRect | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeOverlay();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [closeOverlay]);

  const previewRect = useMemo(() => {
    if (!hoverTarget || hoverTarget === "full") return null;
    const t = resolveCaptureTarget(hoverTarget);
    return t?.rect ?? null;
  }, [hoverTarget]);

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
      // Render the flash element synchronously inside the click handler
      // so React paints it on the next frame, before toBlob blocks. The
      // flash carries data-screenshot-hide (see the <div> at the bottom
      // of this component) so html-to-image filters it out of the PNG.
      const rect = target.rect;
      setFlash({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      });

      try {
        const result = await captureScreenshot(target.element);
        const toastByStatus: Record<typeof result.clipboard, string> = {
          copied: `${target.label} saved and copied to clipboard`,
          skipped: `${target.label} saved`,
          failed: `${target.label} saved (clipboard copy failed)`,
        };
        showToast(toastByStatus[result.clipboard]);
        const ui = useUIStore.getState();
        if (useSettingsStore.getState().isTabVisible("screenshots")) {
          setActiveRightTab("screenshots");
        }
        ui.signalScreenshotsRefresh();
        ui.highlightScreenshot(result.entry.id);
        // Close after the flash animation completes (350ms).
        window.setTimeout(() => closeOverlay(), 380);
      } catch {
        showToast("Failed to capture screenshot");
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
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          showToast("Screen recording permission was denied");
        } else {
          const msg = err instanceof Error ? err.message : "Failed to start";
          showToast(`Recording failed: ${msg}`);
        }
      }
    }
  }

  function handleBackdropClick(e: React.MouseEvent) {
    // Backdrop click closes; clicks on the card stop propagation.
    if (e.target === e.currentTarget) {
      closeOverlay();
    }
  }

  return (
    <>
      <div className={`${classes.root} ${animClasses.fadeIn}`} onClick={handleBackdropClick} role="dialog" aria-modal="false" aria-label="Capture" data-screenshot-hide="">
        <div className={classes.card} onClick={(e) => e.stopPropagation()}>
          <div className={classes.header}>
            <div>
              <h2 className={classes.title}>
                {stage === "mode"
                  ? "Capture"
                  : mode === "screenshot"
                    ? "Screenshot — choose target"
                    : "Record — choose target"}
              </h2>
              <p className={classes.subtitle}>
                {stage === "mode"
                  ? "Pick a mode"
                  : mode === "screenshot"
                    ? "Saved server-side + copied to clipboard"
                    : "Saved as a WebM download when you stop"}
              </p>
            </div>
            <button className={classes.close} onClick={closeOverlay} aria-label="Close">
              <IconX size={18} />
            </button>
          </div>

          {stage === "mode" && (
            <div className={classes.tiles}>
              <button className={classes.tile} onClick={() => handleMode("screenshot")}>
                <span className={classes.tileIcon}><IconCamera size={22} /></span>
                <span className={classes.tileLabel}>Screenshot</span>
                <span className={classes.tileHint}>Single PNG</span>
              </button>
              <button className={classes.tile} onClick={() => handleMode("record")}>
                <span className={classes.tileIcon}><IconVideo size={22} /></span>
                <span className={classes.tileLabel}>Record</span>
                <span className={classes.tileHint}>WebM video</span>
              </button>
            </div>
          )}

          {stage === "target" && (
            <>
              <div className={classes.tilesThree}>
                {TARGET_TILES.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      className={classes.tile}
                      onClick={() => handleTarget(t.id)}
                      onMouseEnter={() => setHoverTarget(t.id)}
                      onMouseLeave={() => setHoverTarget(null)}
                    >
                      <span className={classes.tileIcon}><Icon size={20} /></span>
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
