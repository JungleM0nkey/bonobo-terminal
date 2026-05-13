import { lazy, Suspense, useEffect, useState } from "react";
import { useUIStore } from "../../../stores/uiStore.js";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { useRemoteModelsStore } from "../../../stores/remoteModelsStore.js";
import classes from "./FloatingWindowsHost.module.css";

const HtmlPreviewWindow = lazy(() =>
  import("../../chat/floating/HtmlPreviewWindow").then((m) => ({ default: m.HtmlPreviewWindow })),
);

const FloatingChatWindow = lazy(() =>
  import("../../chat/floating/FloatingChatWindow").then((m) => ({ default: m.FloatingChatWindow })),
);

const FloatingScreenshotViewer = lazy(() =>
  import("../../screenshots/FloatingScreenshotViewer").then((m) => ({
    default: m.FloatingScreenshotViewer,
  })),
);

const GlobalProjectScriptEditor = lazy(() =>
  import("../../projects/GlobalProjectScriptEditor").then((m) => ({
    default: m.GlobalProjectScriptEditor,
  })),
);

const LiveWritePreemptModal = lazy(() =>
  import("../../projects/LiveWritePreemptModal").then((m) => ({
    default: m.LiveWritePreemptModal,
  })),
);

// Mounted at app root (rather than inside ModelsPage) so the floating detail
// window can be opened from anywhere — e.g. clicking a model name in chat.
const ModelDetailWindow = lazy(() =>
  import("../../../views/models/components/ModelDetailWindow").then((m) => ({
    default: m.ModelDetailWindow,
  })),
);

const RemoteModelDetailWindow = lazy(() =>
  import("../../../views/models/components/RemoteModelDetailWindow").then((m) => ({
    default: m.RemoteModelDetailWindow,
  })),
);

const CaptureOverlay = lazy(() =>
  import("../../capture/CaptureOverlay").then((m) => ({ default: m.CaptureOverlay })),
);

const RecordingHud = lazy(() =>
  import("../../capture/RecordingHud").then((m) => ({ default: m.RecordingHud })),
);

// Hosts every floating-window surface plus the dim overlay that sits behind
// them. Click on the overlay enters "ghost mode": all open windows fade to
// ~35% opacity and become click-through, leaving the app behind interactive
// so the user can frame screenshots with both visible. Hovering a ghosted
// window restores it to full opacity; clicking inside exits ghost mode.
// Visibility of the overlay itself is controlled in CSS via :has() — it only
// appears when at least one floating window is not minimized.
export function FloatingWindowsHost() {
  const htmlPreviewOpen = useUIStore((s) => s.htmlPreviewContent !== null);
  const floatingChats = useUIStore((s) => s.floatingChatWindows);
  const screenshotViewerEntry = useUIStore((s) => s.screenshotViewerEntry);
  const projectEditorOpen = useUIStore((s) => s.projectEditorTarget !== null);
  const liveWritePreemptOpen = useUIStore((s) => s.liveWritePreemptRequest !== null);
  const modelDetailOpen = useModelsStore((s) => s.detailRepoId !== null);
  const remoteModelDetailOpen = useRemoteModelsStore(
    (s) => s.detailRemoteKey !== null,
  );
  const captureOverlayOpen = useUIStore((s) => s.captureOverlayOpen);
  const recording = useUIStore((s) => s.recording);

  const [ghosted, setGhosted] = useState(false);

  const anyWindowOpen =
    htmlPreviewOpen ||
    floatingChats.size > 0 ||
    screenshotViewerEntry !== null ||
    projectEditorOpen ||
    liveWritePreemptOpen ||
    modelDetailOpen ||
    remoteModelDetailOpen;

  // Clear ghost mode automatically when the last window closes so a freshly
  // opened window starts opaque.
  useEffect(() => {
    if (!anyWindowOpen && ghosted) setGhosted(false);
  }, [anyWindowOpen, ghosted]);

  // Drive the global `data-floating-ghosted` flag + mousemove hover tracking
  // and pointerdown-to-exit while ghosted. Hover detection runs in JS rather
  // than CSS :hover because ghosted windows use `pointer-events: none` for
  // click-through, which also disables :hover.
  useEffect(() => {
    const root = document.documentElement;
    if (!ghosted) {
      delete root.dataset.floatingGhosted;
      return;
    }
    root.dataset.floatingGhosted = "true";

    let raf = 0;
    let pending: { x: number; y: number } | null = null;
    const apply = () => {
      raf = 0;
      if (!pending) return;
      const { x, y } = pending;
      pending = null;
      const wins = document.querySelectorAll<HTMLElement>(
        ".bonoboFloating:not([data-minimized])",
      );
      for (const w of wins) {
        const r = w.getBoundingClientRect();
        const inside = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
        if (inside) w.dataset.ghostHover = "true";
        else delete w.dataset.ghostHover;
      }
    };
    const onMove = (e: MouseEvent) => {
      pending = { x: e.clientX, y: e.clientY };
      if (!raf) raf = requestAnimationFrame(apply);
    };
    // A pointerdown landing inside a window means the user is hovering it
    // (otherwise pointer-events: none would have routed the click to the
    // app behind). Treat that as the explicit exit from ghost mode.
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".bonoboFloating")) setGhosted(false);
    };

    document.addEventListener("mousemove", onMove);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("pointerdown", onDown, true);
      if (raf) cancelAnimationFrame(raf);
      delete root.dataset.floatingGhosted;
      document
        .querySelectorAll<HTMLElement>(".bonoboFloating[data-ghost-hover]")
        .forEach((w) => {
          delete w.dataset.ghostHover;
        });
    };
  }, [ghosted]);

  const handleDimClick = () => {
    setGhosted(true);
  };

  return (
    <>
      <div className={classes.dimOverlay} aria-hidden="true" onClick={handleDimClick} />
      {htmlPreviewOpen && (
        <Suspense fallback={null}>
          <HtmlPreviewWindow />
        </Suspense>
      )}
      {floatingChats.size > 0 && (
        <Suspense fallback={null}>
          {Array.from(floatingChats.entries()).map(([convId, pos]) => (
            <FloatingChatWindow key={convId} convId={convId} initialPos={pos} />
          ))}
        </Suspense>
      )}
      {screenshotViewerEntry && (
        <Suspense fallback={null}>
          <FloatingScreenshotViewer />
        </Suspense>
      )}
      {projectEditorOpen && (
        <Suspense fallback={null}>
          <GlobalProjectScriptEditor />
        </Suspense>
      )}
      {liveWritePreemptOpen && (
        <Suspense fallback={null}>
          <LiveWritePreemptModal />
        </Suspense>
      )}
      {modelDetailOpen && (
        <Suspense fallback={null}>
          <ModelDetailWindow />
        </Suspense>
      )}
      {remoteModelDetailOpen && (
        <Suspense fallback={null}>
          <RemoteModelDetailWindow />
        </Suspense>
      )}
      {captureOverlayOpen && (
        <Suspense fallback={null}>
          <CaptureOverlay />
        </Suspense>
      )}
      {recording && (
        <Suspense fallback={null}>
          <RecordingHud />
        </Suspense>
      )}
    </>
  );
}
