import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Modal } from "@bonobo/ui";
import { Loader, Text, ActionIcon, Tooltip, Button } from "@bonobo/ui";
import { IconTerminal, IconTopologyStar3, IconDownload, IconCamera, IconRefresh, IconFileDownload, IconChartDots3, IconBrain, IconMap, IconTrash, IconGauge, IconDatabase, IconUpload, IconX, IconFolderCode, IconPlus, IconFolderShare, IconCpu, IconWand } from "@tabler/icons-react";
import { UpdatePanel } from "../settings/update/UpdatePanel";
import type { ScreenshotsRefHandle } from "../screenshots/ScreenshotsView";
import type { DownloadsRefHandle } from "../downloads/DownloadsView";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { fetchJson } from "../../services/api";
import type { DistroId } from "../terminal/distroIcons";
import { PanelTabs, SvgPanZoomViewer } from "@bonobo/ui";
import classes from "./RightPanel.module.css";

const TerminalView = lazy(() =>
  import("../terminal/Terminal").then((m) => ({ default: m.TerminalView })),
);
const KnowledgeMapView = lazy(() =>
  import("../knowledge-map/KnowledgeMapView").then((m) => ({
    default: m.KnowledgeMapView,
  })),
);
const DownloadsView = lazy(() =>
  import("../downloads/DownloadsView").then((m) => ({
    default: m.DownloadsView,
  })),
);
const MemoryGraphView = lazy(() =>
  import("../memory-graph/MemoryGraphView").then((m) => ({
    default: m.MemoryGraphView,
  })),
);
const ScreenshotsView = lazy(() =>
  import("../screenshots/ScreenshotsView").then((m) => ({
    default: m.ScreenshotsView,
  })),
);
const BenchmarkView = lazy(() =>
  import("../benchmarks/BenchmarkView").then((m) => ({
    default: m.BenchmarkView,
  })),
);
const KnowledgeBaseView = lazy(() =>
  import("../knowledge/KnowledgeView").then((m) => ({ default: m.KnowledgeView })),
);
const ProjectsView = lazy(() =>
  import("../projects/ProjectsView").then((m) => ({ default: m.ProjectsView })),
);

const ModelsPage = lazy(() =>
  import("../../views/models/ModelsPage").then((m) => ({ default: m.ModelsPage })),
);
const SkillsPage = lazy(() =>
  import("../../views/skills/SkillsPage").then((m) => ({ default: m.SkillsPage })),
);

export function RightPanel() {
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const [localDistro, setLocalDistro] = useState<DistroId>("unknown");
  const activeTab = useUIStore((s) => s.activeRightTab);
  const setActiveRightTab = useUIStore((s) => s.setActiveRightTab);
  const terminalHasNewOutput = useUIStore((s) => s.terminalHasNewOutput);
  const [knowledgeView, setKnowledgeView] = useState("map");
  const [legendOpen, setLegendOpen] = useState(false);
  const screenshotsRefreshRef = useRef<(() => void) | null>(null);
  const screenshotsHandleRef = useRef<ScreenshotsRefHandle | null>(null);
  const [screenshotCount, setScreenshotCount] = useState(0);
  const [deleteAllScreenshotsOpen, setDeleteAllScreenshotsOpen] = useState(false);
  const [addDownloadOpen, setAddDownloadOpen] = useState(false);
  const [clearAllDownloadsOpen, setClearAllDownloadsOpen] = useState(false);
  const downloadsHandleRef = useRef<DownloadsRefHandle | null>(null);
  const [downloadCount, setDownloadCount] = useState(0);
  const kbUploadRef = useRef<(() => void) | null>(null);
  const projectsCreateRef = useRef<(() => void) | null>(null);
  const skillsRescanRef = useRef<(() => void) | null>(null);
  const skillNewCount = useUIStore((s) => s.skillNewCount);
  const setSkillNewCount = useUIStore((s) => s.setSkillNewCount);
  const hiddenTabs = useSettingsStore((s) => s.hiddenTabs);
  const diagramPanelSvg = useUIStore((s) => s.diagramPanelSvg);
  const closeDiagramPanel = useUIStore((s) => s.closeDiagramPanel);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const toggleUpdateModal = useCallback(() => setUpdateModalOpen((v) => !v), []);

  // Update toast — bottom-right inline notification
  const [updateToast, setUpdateToast] = useState<{ latestBuild: number; currentBuild: string } | null>(null);
  const [toastDismissing, setToastDismissing] = useState(false);

  const dismissToast = useCallback(() => {
    setToastDismissing(true);
    setTimeout(() => { setUpdateToast(null); setToastDismissing(false); }, 200);
  }, []);

  const handleToastClick = useCallback(() => {
    setUpdateToast(null);
    setToastDismissing(false);
    setUpdateModalOpen(true);
  }, []);

  // Listen for update availability + open-updater events
  useEffect(() => {
    const onAvailable = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setUpdateToast(detail);
      // Auto-dismiss after 15s
      setTimeout(() => setUpdateToast((prev) => prev === detail ? null : prev), 15000);
    };
    const onOpen = () => setUpdateModalOpen(true);
    window.addEventListener("ta:update-available", onAvailable);
    window.addEventListener("ta:open-updater", onOpen);
    return () => {
      window.removeEventListener("ta:update-available", onAvailable);
      window.removeEventListener("ta:open-updater", onOpen);
    };
  }, []);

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

  // Fallback to terminal if the active tab gets hidden
  useEffect(() => {
    if (activeTab !== "terminal" && hiddenTabs.includes(activeTab)) {
      setActiveRightTab("terminal");
    }
  }, [hiddenTabs, activeTab, setActiveRightTab]);

  // Auto-refresh screenshots when switching to that tab
  useEffect(() => {
    if (activeTab === "screenshots") {
      screenshotsRefreshRef.current?.();
    }
  }, [activeTab]);

  // Clear the Skills badge whenever the tab is active. Driven by activeTab
  // (not by SkillsPage mount) because PanelTabs keeps panels mounted after
  // first activation, so a mount-only clear wouldn't fire on re-navigation.
  useEffect(() => {
    if (activeTab === "skills") setSkillNewCount(0);
  }, [activeTab, setSkillNewCount]);

  const placeholder = (msg: string) => (
    <div className={classes.placeholder}>
      <Text c="dimmed" size="sm">{msg}</Text>
    </div>
  );

  const loader = (
    <div className={classes.placeholder}>
      <Loader size="sm" />
    </div>
  );

  // Collapse tab labels to icons when they overflow the available width,
  // instead of letting the tab scroller overflow horizontally. Hysteresis via
  // a recorded "full width" prevents oscillation between compact/labeled modes.
  const tabsRootRef = useRef<HTMLDivElement | null>(null);
  const compactState = useRef<{ compact: boolean; fullWidth: number }>({ compact: false, fullWidth: 0 });

  useLayoutEffect(() => {
    const root = tabsRootRef.current;
    if (!root) return;

    const measure = () => {
      const scroller = root.querySelector<HTMLElement>('[class*="_tabs_"]');
      if (!scroller) return;
      const clientW = scroller.clientWidth;
      const scrollW = scroller.scrollWidth;
      const st = compactState.current;
      if (!st.compact) {
        if (scrollW > clientW) {
          st.fullWidth = scrollW;
          st.compact = true;
          root.setAttribute("data-compact", "true");
        }
      } else if (clientW >= st.fullWidth) {
        st.compact = false;
        root.setAttribute("data-compact", "false");
      }
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);

    // Re-measure when the tab set changes (e.g. Diagram tab toggles on/off).
    // Scope the mutation observer to the tab scroller so we don't react to
    // tab-panel content changes.
    const scroller = root.querySelector<HTMLElement>('[class*="_tabs_"]');
    let mo: MutationObserver | undefined;
    if (scroller) {
      mo = new MutationObserver(() => {
        compactState.current.compact = false;
        root.setAttribute("data-compact", "false");
        requestAnimationFrame(measure);
      });
      mo.observe(scroller, { childList: true });
    }

    return () => { ro.disconnect(); mo?.disconnect(); };
  }, []);

  return (
    <div ref={tabsRootRef} className={classes.tabsWrapper}>
    <PanelTabs value={activeTab} onChange={(v) => { if (v) { setActiveRightTab(v); if (v !== "diagram") closeDiagramPanel(); } }}>
      <PanelTabs.List
        actions={
          <>
            {activeTab === "screenshots" && (
              <PanelTabs.Actions>
                <Tooltip label="Delete all screenshots">
                  <ActionIcon variant="subtle" size="sm" color="orange" aria-label="Delete all screenshots" disabled={screenshotCount === 0} onClick={() => setDeleteAllScreenshotsOpen(true)} className={classes.tabActionBtn}>
                    <IconTrash size={15} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="Refresh screenshots">
                  <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Refresh screenshots" onClick={() => screenshotsRefreshRef.current?.()} className={classes.tabActionBtn}>
                    <IconRefresh size={15} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="Export all to folder">
                  <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Export all screenshots" onClick={() => screenshotsHandleRef.current?.exportAll()} className={classes.tabActionBtn}>
                    <IconFolderShare size={15} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
              </PanelTabs.Actions>
            )}
            {activeTab === "downloads" && (
              <PanelTabs.Actions>
                <Tooltip label="Clear all downloads">
                  <ActionIcon variant="subtle" size="sm" color="orange" aria-label="Clear all downloads" disabled={downloadCount === 0} onClick={() => setClearAllDownloadsOpen(true)} className={classes.tabActionBtn}>
                    <IconTrash size={15} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="Add download">
                  <ActionIcon variant="subtle" size="sm" color="cyan" aria-label="Add download" onClick={() => setAddDownloadOpen(true)} className={classes.tabActionBtn}>
                    <IconFileDownload size={15} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
              </PanelTabs.Actions>
            )}
            {activeTab === "kb" && (
              <PanelTabs.Actions>
                <Tooltip label="Upload document">
                  <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Upload document" onClick={() => kbUploadRef.current?.()} className={classes.tabActionBtn}>
                    <IconUpload size={15} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
              </PanelTabs.Actions>
            )}
            {activeTab === "projects" && (
              <PanelTabs.Actions>
                <Tooltip label="New project">
                  <ActionIcon variant="subtle" size="sm" color="cyan" aria-label="New project" onClick={() => projectsCreateRef.current?.()} className={classes.tabActionBtn}>
                    <IconPlus size={15} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
              </PanelTabs.Actions>
            )}
            {activeTab === "skills" && (
              <PanelTabs.Actions>
                <Tooltip label="Rescan skills directories">
                  <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Rescan skills" onClick={() => skillsRescanRef.current?.()} className={classes.tabActionBtn}>
                    <IconRefresh size={15} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
              </PanelTabs.Actions>
            )}
          </>
        }
      >
        <PanelTabs.Tab value="terminal" icon={<IconTerminal size={14} />} indicator={terminalHasNewOutput && activeTab !== "terminal"}>
          Terminal
        </PanelTabs.Tab>
        {!hiddenTabs.includes("knowledge") && (
          <PanelTabs.Tab value="knowledge" icon={<IconTopologyStar3 size={14} />}>Graph</PanelTabs.Tab>
        )}
        {!hiddenTabs.includes("downloads") && (
          <PanelTabs.Tab value="downloads" icon={<IconDownload size={14} />}>Downloads</PanelTabs.Tab>
        )}
        {!hiddenTabs.includes("screenshots") && (
          <PanelTabs.Tab value="screenshots" icon={<IconCamera size={14} />}>Screenshots</PanelTabs.Tab>
        )}
        {!hiddenTabs.includes("benchmarks") && (
          <PanelTabs.Tab value="benchmarks" icon={<IconGauge size={14} />}>Benchmarks</PanelTabs.Tab>
        )}
        {!hiddenTabs.includes("kb") && (
          <PanelTabs.Tab value="kb" icon={<IconDatabase size={14} />}>KB</PanelTabs.Tab>
        )}
        {!hiddenTabs.includes("projects") && (
          <PanelTabs.Tab value="projects" icon={<IconFolderCode size={14} />}>Projects</PanelTabs.Tab>
        )}
        {!hiddenTabs.includes("models") && (
          <PanelTabs.Tab value="models" icon={<IconCpu size={14} />}>Models</PanelTabs.Tab>
        )}
        {!hiddenTabs.includes("skills") && (
          <PanelTabs.Tab value="skills" icon={<IconWand size={14} />} indicator={skillNewCount > 0 && activeTab !== "skills"}>
            Skills
          </PanelTabs.Tab>
        )}
        {diagramPanelSvg && (
          <PanelTabs.Tab value="diagram" icon={<IconChartDots3 size={14} />}>Diagram</PanelTabs.Tab>
        )}
      </PanelTabs.List>

      <PanelTabs.Panel value="terminal">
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
      </PanelTabs.Panel>

      {!hiddenTabs.includes("knowledge") && (
        <PanelTabs.Panel value="knowledge">
          <div className={classes.knowledgePanel}>
            <Suspense fallback={loader}>
              {knowledgeView === "map" ? (
                <KnowledgeMapView legendOpen={legendOpen} />
              ) : (
                <MemoryGraphView />
              )}
            </Suspense>
            <div className={`${classes.knowledgeToolbar} ${legendOpen ? classes.knowledgeToolbarExpanded : ""}`}>
              <button
                className={`${classes.knowledgeBtn} ${knowledgeView === "map" ? classes.knowledgeBtnActive : ""}`}
                onClick={() => setKnowledgeView("map")}
                title="Map"
              >
                <IconTopologyStar3 size={13} stroke={1.5} />
                Map
              </button>
              <button
                className={`${classes.knowledgeBtn} ${knowledgeView === "memory" ? classes.knowledgeBtnActive : ""} ${!activeConversationId ? classes.knowledgeBtnDisabled : ""}`}
                onClick={() => activeConversationId && setKnowledgeView("memory")}
                title={activeConversationId ? "Memory" : "Start a conversation first"}
              >
                <IconBrain size={13} stroke={1.5} />
                Memory
              </button>
              {knowledgeView === "map" && (
                <button
                  className={`${classes.knowledgeBtn} ${legendOpen ? classes.knowledgeBtnActive : ""}`}
                  onClick={() => setLegendOpen((v) => !v)}
                  title={legendOpen ? "Hide legend" : "Show legend"}
                >
                  <IconMap size={13} stroke={1.5} />
                  Legend
                </button>
              )}
            </div>
          </div>
        </PanelTabs.Panel>
      )}

      {!hiddenTabs.includes("downloads") && (
        <PanelTabs.Panel value="downloads">
          <Suspense fallback={loader}>
            <DownloadsView addModalOpen={addDownloadOpen} onAddModalClose={() => setAddDownloadOpen(false)} onHandleRef={downloadsHandleRef} onCountChange={setDownloadCount} />
          </Suspense>
        </PanelTabs.Panel>
      )}

      {!hiddenTabs.includes("screenshots") && (
        <PanelTabs.Panel value="screenshots">
          <Suspense fallback={loader}>
            <ScreenshotsView onRefreshRef={screenshotsRefreshRef} onHandleRef={screenshotsHandleRef} onCountChange={setScreenshotCount} />
          </Suspense>
        </PanelTabs.Panel>
      )}

      {!hiddenTabs.includes("benchmarks") && (
        <PanelTabs.Panel value="benchmarks">
          <Suspense fallback={loader}>
            <BenchmarkView />
          </Suspense>
        </PanelTabs.Panel>
      )}

      {!hiddenTabs.includes("kb") && (
        <PanelTabs.Panel value="kb">
          <Suspense fallback={loader}>
            <KnowledgeBaseView onUploadRef={kbUploadRef} />
          </Suspense>
        </PanelTabs.Panel>
      )}

      {!hiddenTabs.includes("projects") && (
        <PanelTabs.Panel value="projects">
          <Suspense fallback={loader}>
            <ProjectsView onCreateRef={projectsCreateRef} />
          </Suspense>
        </PanelTabs.Panel>
      )}

      {!hiddenTabs.includes("models") && (
        <PanelTabs.Panel value="models">
          <Suspense fallback={loader}>
            <ModelsPage />
          </Suspense>
        </PanelTabs.Panel>
      )}

      {!hiddenTabs.includes("skills") && (
        <PanelTabs.Panel value="skills">
          <Suspense fallback={loader}>
            <SkillsPage onRescanRef={skillsRescanRef} />
          </Suspense>
        </PanelTabs.Panel>
      )}

      {diagramPanelSvg && (
        <PanelTabs.Panel value="diagram">
          <SvgPanZoomViewer svg={diagramPanelSvg} />
        </PanelTabs.Panel>
      )}

      {/* ── Update toast (bottom-right) ── */}
      {updateToast && (
        <div className={`${classes.updateToast} ${toastDismissing ? classes.updateToastOut : ""}`}>
          <div className={classes.updateToastAccent} />
          <div className={classes.updateToastContent} onClick={handleToastClick}>
            <div className={classes.updateToastTitle}>ik_llama.cpp update</div>
            <div className={classes.updateToastMeta}>
              b{updateToast.latestBuild} available &middot; current: {typeof updateToast.currentBuild === "number" ? `b${updateToast.currentBuild}` : updateToast.currentBuild}
            </div>
          </div>
          <button className={classes.updateToastClose} onClick={dismissToast} aria-label="Dismiss">
            <IconX size={12} />
          </button>
        </div>
      )}

      <Modal
        opened={updateModalOpen}
        onClose={toggleUpdateModal}
        title={<Text size="sm" fw={600}>ik_llama.cpp Updates</Text>}
        size="md"
        centered
      >
        <UpdatePanel />
      </Modal>

      <Modal
        opened={deleteAllScreenshotsOpen}
        onClose={() => setDeleteAllScreenshotsOpen(false)}
        title={<Text size="sm" fw={600}>Delete all screenshots?</Text>}
        size="sm"
        centered
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Text size="sm">
            This will permanently delete all {screenshotCount} screenshot{screenshotCount !== 1 ? "s" : ""}. This action cannot be undone.
          </Text>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button variant="subtle" onClick={() => setDeleteAllScreenshotsOpen(false)}>
              Cancel
            </Button>
            <Button variant="filled" color="red" onClick={() => {
              screenshotsHandleRef.current?.removeAll();
              setDeleteAllScreenshotsOpen(false);
            }}>
              Delete all
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        opened={clearAllDownloadsOpen}
        onClose={() => setClearAllDownloadsOpen(false)}
        title={<Text size="sm" fw={600}>Clear all downloads?</Text>}
        size="sm"
        centered
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Text size="sm">
            This will cancel and remove all {downloadCount} download{downloadCount !== 1 ? "s" : ""} from the list. This action cannot be undone.
          </Text>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button variant="subtle" onClick={() => setClearAllDownloadsOpen(false)}>
              Cancel
            </Button>
            <Button variant="filled" color="red" onClick={() => {
              downloadsHandleRef.current?.cancelAll();
              setClearAllDownloadsOpen(false);
            }}>
              Clear all
            </Button>
          </div>
        </div>
      </Modal>
    </PanelTabs>
    </div>
  );
}
