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

// Mounted at app root (rather than inside ModelsPage) so the floating detail
// window can be opened from anywhere — e.g. clicking a model name in chat.
const ModelDetailWindow = lazy(() =>
  import("../../../views/models/components/ModelDetailWindow").then((m) => ({
    default: m.ModelDetailWindow,
  })),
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
  const modelDetailOpen = useModelsStore((s) => s.detailRepoId !== null);

  const handleDimClick = () => {
    const ui = useUIStore.getState();
    if (htmlPreviewOpen) ui.closeHtmlPreview();
    if (projectEditorOpen) ui.closeProjectEditor();
    if (screenshotViewerEntry) ui.closeScreenshotViewer();
    if (floatingChats.size > 0) {
      for (const convId of floatingChats.keys()) ui.closeFloatingChat(convId);
    }
    if (modelDetailOpen) useModelsStore.getState().closeModelDetail();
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
      {modelDetailOpen && (
        <Suspense fallback={null}>
          <ModelDetailWindow />
        </Suspense>
      )}
    </>
  );
}
