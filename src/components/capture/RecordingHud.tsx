/**
 * Floating "REC 0:42 [Stop]" pill shown while a screen recording is active.
 * Mounted at the top of the viewport from FloatingWindowsHost — visibility
 * is bound to uiStore.recording.
 *
 * Calls `stopRecording()` to trigger the WebM file download. Store cleanup
 * + the "saved" toast are both handled by the `onStop` callback passed
 * into `startRecording` from CaptureOverlay, so they fire on every code
 * path (HUD button AND browser "Stop sharing"). This HUD only owns its
 * own button-disabled state.
 */

import { useEffect, useRef, useState } from "react";
import { IconPlayerStopFilled } from "@tabler/icons-react";
import { useUIStore } from "../../stores/uiStore.js";
import { stopRecording } from "../../services/recordingService";
import classes from "./RecordingHud.module.css";

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function RecordingHud() {
  const startedAt = useUIStore((s) => s.recordingStartTime);
  const showToast = useUIStore((s) => s.showToast);

  const [elapsed, setElapsed] = useState(() =>
    startedAt ? Date.now() - startedAt : 0,
  );
  const [stopping, setStopping] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!startedAt) return;
    setElapsed(Date.now() - startedAt);
    timerRef.current = window.setInterval(() => {
      setElapsed(Date.now() - startedAt);
    }, 250);
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, [startedAt]);

  async function handleStop() {
    if (stopping) return;
    setStopping(true);
    try {
      // The `onStop` callback registered in startRecording handles the
      // store cleanup + success toast — we just need to fire stopRecording
      // and surface any error case.
      await stopRecording();
    } catch (err) {
      console.error("[capture] recording stop failed", {
        name: (err as { name?: unknown })?.name,
        message: (err as { message?: unknown })?.message,
        constructor: (err as { constructor?: { name?: string } })?.constructor?.name,
        isError: err instanceof Error,
        stack: (err as { stack?: string })?.stack?.split("\n").slice(0, 6).join("\n"),
        raw: err,
      });
      let msg: string;
      if (err instanceof Error) {
        msg = err.message && err.message !== "undefined" ? err.message : err.name || "Failed to stop";
      } else {
        msg = "Failed to stop";
      }
      showToast(`Stop failed: ${msg}`);
      // Defensive fallback if onStop never fires (e.g. service in an odd
      // state). Idempotent with the callback path.
      const ui = useUIStore.getState();
      ui.setRecording(false);
      ui.setRecordingStartTime(null);
    } finally {
      setStopping(false);
    }
  }

  return (
    <div className={classes.root} role="status" aria-live="polite">
      <span className={classes.dot} aria-hidden="true" />
      <span className={classes.label}>REC</span>
      <span className={classes.timer}>{formatElapsed(elapsed)}</span>
      <button className={classes.stop} onClick={handleStop} disabled={stopping}>
        <IconPlayerStopFilled size={12} />
        {stopping ? "Stopping…" : "Stop"}
      </button>
    </div>
  );
}
