import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SvgPanZoomViewer, Text } from "@bonobo/ui";
import type { ScreenshotsRefHandle } from "../../screenshots/ScreenshotsView";
import type { DownloadsRefHandle } from "../../downloads/DownloadsView";
import { useConversationStore } from "../../../stores/conversationStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { fetchJson } from "../../../services/api";
import type { DistroId } from "../../terminal/distroIcons";
import { TabBar, RIGHT_TABS, mergeOrderedTabIds } from "../../shared/TabBar";
import { PanelLoading } from "../../shared/PanelLoading";
import { KnowledgeMemoryPanel } from "./KnowledgeMemoryPanel";
import { UpdateToast } from "./UpdateToast";
import { useUpdateAvailability } from "./useUpdateAvailability";
import { renderTabActions } from "./tabActions";
import { UpdateModal } from "./modals/UpdateModal";
import { DeleteAllScreenshotsModal } from "./modals/DeleteAllScreenshotsModal";
import { ClearAllDownloadsModal } from "./modals/ClearAllDownloadsModal";
import classes from "./RightPanel.module.css";

const TerminalView = lazy(() =>
  import("../../terminal/Terminal").then((m) => ({ default: m.TerminalView })),
);
const DownloadsView = lazy(() =>
  import("../../downloads/DownloadsView").then((m) => ({ default: m.DownloadsView })),
);
const ScreenshotsView = lazy(() =>
  import("../../screenshots/ScreenshotsView").then((m) => ({ default: m.ScreenshotsView })),
);
const BenchmarkView = lazy(() =>
  import("../../benchmarks/BenchmarkView").then((m) => ({ default: m.BenchmarkView })),
);
const KnowledgeBaseView = lazy(() =>
  import("../../knowledge/KnowledgeView").then((m) => ({ default: m.KnowledgeView })),
);
const ProjectsView = lazy(() =>
  import("../../projects/ProjectsView").then((m) => ({ default: m.ProjectsView })),
);
const ModelsPage = lazy(() =>
  import("../../../views/models/ModelsPage").then((m) => ({ default: m.ModelsPage })),
);
const SkillsPage = lazy(() =>
  import("../../../views/skills/SkillsPage").then((m) => ({ default: m.SkillsPage })),
);

export function RightPanel() {
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const [localDistro, setLocalDistro] = useState<DistroId>("unknown");
  const activeTab = useUIStore((s) => s.activeRightTab);
  const setActiveRightTab = useUIStore((s) => s.setActiveRightTab);
  const terminalHasNewOutput = useUIStore((s) => s.terminalHasNewOutput);
  const skillNewCount = useUIStore((s) => s.skillNewCount);
  const setSkillNewCount = useUIStore((s) => s.setSkillNewCount);
  const hiddenTabs = useSettingsStore((s) => s.hiddenTabs);
  const rightTabOrder = useSettingsStore((s) => s.rightTabOrder);
  const setRightTabOrder = useSettingsStore((s) => s.setRightTabOrder);
  const diagramPanelSvg = useUIStore((s) => s.diagramPanelSvg);
  const closeDiagramPanel = useUIStore((s) => s.closeDiagramPanel);

  // Imperative handles into lazy-mounted tab views.
  const screenshotsRefreshRef = useRef<(() => void) | null>(null);
  const screenshotsHandleRef = useRef<ScreenshotsRefHandle | null>(null);
  const downloadsHandleRef = useRef<DownloadsRefHandle | null>(null);
  const kbUploadRef = useRef<(() => void) | null>(null);
  const projectsCreateRef = useRef<(() => void) | null>(null);
  const skillsRescanRef = useRef<(() => void) | null>(null);

  // Counts driven by view callbacks; gate destructive tab actions.
  const [screenshotCount, setScreenshotCount] = useState(0);
  const [downloadCount, setDownloadCount] = useState(0);

  // Modals + per-tab side panels.
  const [deleteAllScreenshotsOpen, setDeleteAllScreenshotsOpen] = useState(false);
  const [clearAllDownloadsOpen, setClearAllDownloadsOpen] = useState(false);
  const [addDownloadOpen, setAddDownloadOpen] = useState(false);

  const update = useUpdateAvailability();

  useEffect(() => {
    fetchJson<{ distro: string }>("/api/system/distro")
      .then((data) => {
        if (data) setLocalDistro((data.distro as DistroId) || "unknown");
      })
      .catch(() => {});
  }, []);

  // Skills tab badge — one-shot newCount fetch on mount. The Skills page
  // calls markViewed() and clears the counter when it actually renders.
  useEffect(() => {
    fetchJson<{ newCount?: number }>("/api/skills")
      .then((d) => { if (d?.newCount != null) setSkillNewCount(d.newCount); })
      .catch(() => {});
  }, [setSkillNewCount]);

  // Fallback to terminal if the active tab gets hidden.
  useEffect(() => {
    if (activeTab !== "terminal" && hiddenTabs.includes(activeTab)) {
      setActiveRightTab("terminal");
    }
  }, [hiddenTabs, activeTab, setActiveRightTab]);

  // Auto-refresh screenshots when switching to that tab.
  useEffect(() => {
    if (activeTab === "screenshots") {
      screenshotsRefreshRef.current?.();
    }
  }, [activeTab]);

  // Clear the Skills badge whenever the tab is active. Driven by activeTab
  // (not by SkillsPage mount) because TabBar keeps panels mounted after
  // first activation, so a mount-only clear wouldn't fire on re-navigation.
  useEffect(() => {
    if (activeTab === "skills") setSkillNewCount(0);
  }, [activeTab, setSkillNewCount]);

  const placeholder = (msg: string) => (
    <div className={classes.placeholder}>
      <Text c="dimmed" size="sm">{msg}</Text>
    </div>
  );

  const loader = <PanelLoading variant="list" rows={6} />;

  // Static-tab order: persisted reorder merged with canonical. Append the
  // ephemeral diagram tab last when its SVG is present.
  const orderedIds = useMemo(() => {
    const base = mergeOrderedTabIds(rightTabOrder);
    return diagramPanelSvg ? [...base, "diagram"] : base;
  }, [rightTabOrder, diagramPanelSvg]);

  // Visible IDs filter out hidden tabs; the diagram tab is never in hiddenTabs.
  const visibleIds = useMemo(
    () => orderedIds.filter((id) => {
      const cfg = RIGHT_TABS.find((t) => t.id === id);
      if (!cfg) return false;
      if (cfg.alwaysVisible || cfg.ephemeral) return true;
      return !hiddenTabs.includes(id);
    }),
    [orderedIds, hiddenTabs],
  );

  // Persist reorder. Diagram is ephemeral — strip it before saving.
  const handleReorder = useCallback((ids: string[]) => {
    setRightTabOrder(ids.filter((id) => id !== "diagram"));
  }, [setRightTabOrder]);

  const handleTabChange = useCallback((id: string) => {
    setActiveRightTab(id);
    if (id !== "diagram") closeDiagramPanel();
  }, [setActiveRightTab, closeDiagramPanel]);

  // Short-circuit when the active tab has just been hidden (the fallback
  // useEffect runs after render, so there's a one-frame race window).
  const tabActions = hiddenTabs.includes(activeTab)
    ? null
    : renderTabActions(activeTab, {
      screenshotCount,
      downloadCount,
      screenshotsRefreshRef,
      screenshotsHandleRef,
      kbUploadRef,
      projectsCreateRef,
      skillsRescanRef,
      setDeleteAllScreenshotsOpen,
      setClearAllDownloadsOpen,
      setAddDownloadOpen,
    });

  return (
    <TabBar value={activeTab} onChange={handleTabChange} order={visibleIds} onReorder={handleReorder}>
      <TabBar.List actions={tabActions}>
        {visibleIds.map((id) => {
          const cfg = RIGHT_TABS.find((t) => t.id === id);
          if (!cfg) return null;
          const indicator =
            (id === "terminal" && terminalHasNewOutput && activeTab !== "terminal") ||
            (id === "skills" && skillNewCount > 0 && activeTab !== "skills");
          return (
            <TabBar.Tab key={id} value={id} icon={cfg.icon} indicator={indicator}>
              {cfg.label}
            </TabBar.Tab>
          );
        })}
      </TabBar.List>

      <TabBar.Panel value="terminal">
        {activeConversationId ? (
          <Suspense fallback={loader}>
            <TerminalView
              key={activeConversationId}
              conversationId={activeConversationId}
              distro={localDistro}
            />
          </Suspense>
        ) : (
          placeholder("Terminal will appear here once a conversation starts.")
        )}
      </TabBar.Panel>

      {!hiddenTabs.includes("knowledge") && (
        <TabBar.Panel value="knowledge">
          <KnowledgeMemoryPanel activeConversationId={activeConversationId} />
        </TabBar.Panel>
      )}

      {!hiddenTabs.includes("downloads") && (
        <TabBar.Panel value="downloads">
          <Suspense fallback={loader}>
            <DownloadsView addModalOpen={addDownloadOpen} onAddModalClose={() => setAddDownloadOpen(false)} onHandleRef={downloadsHandleRef} onCountChange={setDownloadCount} />
          </Suspense>
        </TabBar.Panel>
      )}

      {!hiddenTabs.includes("screenshots") && (
        <TabBar.Panel value="screenshots">
          <Suspense fallback={loader}>
            <ScreenshotsView onRefreshRef={screenshotsRefreshRef} onHandleRef={screenshotsHandleRef} onCountChange={setScreenshotCount} />
          </Suspense>
        </TabBar.Panel>
      )}

      {!hiddenTabs.includes("benchmarks") && (
        <TabBar.Panel value="benchmarks">
          <Suspense fallback={loader}>
            <BenchmarkView />
          </Suspense>
        </TabBar.Panel>
      )}

      {!hiddenTabs.includes("kb") && (
        <TabBar.Panel value="kb">
          <Suspense fallback={loader}>
            <KnowledgeBaseView onUploadRef={kbUploadRef} />
          </Suspense>
        </TabBar.Panel>
      )}

      {!hiddenTabs.includes("projects") && (
        <TabBar.Panel value="projects">
          <Suspense fallback={loader}>
            <ProjectsView onCreateRef={projectsCreateRef} />
          </Suspense>
        </TabBar.Panel>
      )}

      {!hiddenTabs.includes("models") && (
        <TabBar.Panel value="models">
          <Suspense fallback={loader}>
            <ModelsPage />
          </Suspense>
        </TabBar.Panel>
      )}

      {!hiddenTabs.includes("skills") && (
        <TabBar.Panel value="skills">
          <Suspense fallback={loader}>
            <SkillsPage onRescanRef={skillsRescanRef} />
          </Suspense>
        </TabBar.Panel>
      )}

      {diagramPanelSvg && (
        <TabBar.Panel value="diagram">
          <SvgPanZoomViewer svg={diagramPanelSvg} />
        </TabBar.Panel>
      )}

      {update.toast && (
        <UpdateToast
          toast={update.toast}
          dismissing={update.dismissing}
          onClick={update.handleToastClick}
          onDismiss={update.dismissToast}
        />
      )}

      <UpdateModal opened={update.modalOpen} onClose={update.toggleModal} />

      <DeleteAllScreenshotsModal
        opened={deleteAllScreenshotsOpen}
        onClose={() => setDeleteAllScreenshotsOpen(false)}
        count={screenshotCount}
        onConfirm={() => screenshotsHandleRef.current?.removeAll()}
      />

      <ClearAllDownloadsModal
        opened={clearAllDownloadsOpen}
        onClose={() => setClearAllDownloadsOpen(false)}
        count={downloadCount}
        onConfirm={() => downloadsHandleRef.current?.cancelAll()}
      />
    </TabBar>
  );
}
