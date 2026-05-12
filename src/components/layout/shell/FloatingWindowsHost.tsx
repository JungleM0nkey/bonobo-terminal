import { lazy, Suspense } from "react";
import { useUIStore } from "../../../stores/uiStore.js";
import { useModelsStore } from "../../../stores/modelsStore.js";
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

const CaptureOverlay = lazy(() =>
  import("../../capture/CaptureOverlay").then((m) => ({ default: m.CaptureOverlay })),
);

const RecordingHud = lazy(() =>
  import("../../capture/RecordingHud").then((m) => ({ default: m.RecordingHud })),
);

// Hosts every floating-window surface plus the dim overlay that sits behind
// them. Click on the overlay closes every open, non-minimized window.
// Visibility of the overlay itself is controlled in CSS via :has() — it only
// appears when at least one floating window is not minimized — so by the time
// the click fires we know there's something to dismiss.
export function FloatingWindowsHost() {
  const htmlPreviewOpen = useUIStore((s) => s.htmlPreviewContent !== null);
  const floatingChats = useUIStore((s) => s.floatingChatWindows);
  const screenshotViewerEntry = useUIStore((s) => s.screenshotViewerEntry);
  const projectEditorOpen = useUIStore((s) => s.projectEditorTarget !== null);
  const liveWritePreemptOpen = useUIStore((s) => s.liveWritePreemptRequest !== null);
  const modelDetailOpen = useModelsStore((s) => s.detailRepoId !== null);
  const captureOverlayOpen = useUIStore((s) => s.captureOverlayOpen);
  const recording = useUIStore((s) => s.recording);

  // Read live store state inside the handler so guards aren't snapshot at
  // render time — a window opened/closed between renders would otherwise be
  // skipped or double-acted.
  const handleDimClick = () => {
    const ui = useUIStore.getState();
    if (ui.htmlPreviewContent !== null) ui.closeHtmlPreview();
    if (ui.projectEditorTarget !== null) ui.closeProjectEditor();
    if (ui.screenshotViewerEntry) ui.closeScreenshotViewer();
    for (const convId of ui.floatingChatWindows.keys()) ui.closeFloatingChat(convId);
    const models = useModelsStore.getState();
    if (models.detailRepoId !== null) {
      models.closeModelDetail();
      // Details is anchored to the right-slideout providers tab; closing
      // the overlay collapses the slideout too so the user lands back at
      // the main app surface in one click.
      if (ui.settingsOpen) ui.toggleSettings();
    }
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
