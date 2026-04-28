import { lazy, Suspense, useEffect } from "react";
import { AppShell } from "@bonobo/ui";
import { PanelGroup, Panel, PanelResizeHandle } from "react-resizable-panels";
import { AuthRequiredBanner } from "./AuthRequiredBanner";
import { ChatPanel } from "./ChatPanel";
import { RightPanel } from "./RightPanel";
import { StatusBar } from "./StatusBar";
import { SettingsDrawer } from "../settings/SettingsDrawer";
import { useLlamaStatus } from "../../hooks/useLlamaStatus";
import { usePresetSync } from "../../hooks/usePresetSync";
import { useModelPortalEvents } from "../../hooks/useModelPortalEvents";
import { apiFetch } from "../../services/api";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useModelsStore } from "../../stores/modelsStore.js";
import classes from "./AppLayout.module.css";

const HtmlPreviewWindow = lazy(() =>
  import("../chat/floating/HtmlPreviewWindow").then((m) => ({ default: m.HtmlPreviewWindow })),
);

const FloatingChatWindow = lazy(() =>
  import("../chat/floating/FloatingChatWindow").then((m) => ({ default: m.FloatingChatWindow })),
);

const FloatingScreenshotViewer = lazy(() =>
  import("../screenshots/FloatingScreenshotViewer").then((m) => ({
    default: m.FloatingScreenshotViewer,
  })),
);

const GlobalProjectScriptEditor = lazy(() =>
  import("../projects/GlobalProjectScriptEditor").then((m) => ({
    default: m.GlobalProjectScriptEditor,
  })),
);

// Mounted at app root (rather than inside ModelsPage) so the floating detail
// window can be opened from anywhere — e.g. clicking a model name in chat.
const ModelDetailWindow = lazy(() =>
  import("../../views/models/components/ModelDetailWindow").then((m) => ({
    default: m.ModelDetailWindow,
  })),
);

export function AppLayout() {
  const authToken = useSettingsStore((s) => s.authToken);
  const htmlPreviewOpen = useUIStore((s) => s.htmlPreviewContent !== null);
  const floatingChats = useUIStore((s) => s.floatingChatWindows);
  const screenshotViewerEntry = useUIStore((s) => s.screenshotViewerEntry);
  const projectEditorOpen = useUIStore((s) => s.projectEditorTarget !== null);
  const modelDetailOpen = useModelsStore((s) => s.detailRepoId !== null);
  useLlamaStatus(authToken);
  usePresetSync(authToken);
  useModelPortalEvents();

  // Fetch terminal username once at startup
  useEffect(() => {
    apiFetch("/api/system/whoami")
      .then((r) => r.json())
      .then((d) => { if (d.user) useSettingsStore.getState().setUsername(d.user); })
      .catch(() => {});
  }, []);

  // Bootstrap the local-presets store at app start and refresh on every
  // preset-change signal (auto-registration, swap, deletion). Single-source
  // ownership avoids the duplicate fetches we used to trigger from
  // useModelPanelState + usePresetForRepo independently.
  const presetChangedSeq = useUIStore((s) => s.presetChangedSeq);
  useEffect(() => {
    void useModelsStore.getState().loadPresets();
  }, [presetChangedSeq]);

  // Global screenshot shortcut: Ctrl+Shift+S (or Cmd+Shift+S on Mac)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("bonobo:screenshot"));
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Click on the dim overlay: close every open, non-minimized floating window.
  // Visibility of the overlay itself is controlled in CSS via :has() — it only
  // appears when at least one floating window is not minimized — so by the
  // time this fires we know there's something to dismiss.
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
    <AppShell footer={{ height: 32 }} padding={0}>
      <SettingsDrawer />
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

      <AppShell.Main className={classes.main}>
        <AuthRequiredBanner />
        <PanelGroup direction="horizontal" autoSaveId="main-layout">
          <Panel defaultSize={50} minSize={30}>
            <ChatPanel />
          </Panel>
          <PanelResizeHandle className={classes.resizeHandle} />
          <Panel defaultSize={50} minSize={20}>
            <RightPanel />
          </Panel>
        </PanelGroup>
      </AppShell.Main>

      <AppShell.Footer className={classes.footer}>
        <StatusBar />
      </AppShell.Footer>
    </AppShell>
  );
}
