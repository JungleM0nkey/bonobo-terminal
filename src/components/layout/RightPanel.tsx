import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Modal, Tabs, Loader, Text, ActionIcon, Tooltip, Group } from "@mantine/core";
import { IconTerminal, IconTopologyStar3, IconSettings, IconDownload, IconCamera, IconRefresh, IconFileDownload, IconChartDots3, IconBrain, IconMap, IconTrash, IconGauge, IconDatabase, IconScreenShare, IconPlayerStop, IconUpload, IconX, IconShieldLock, IconShield, IconFolderCode, IconPlus } from "@tabler/icons-react";
import { UpdatePanel } from "../settings/UpdatePanel";
import type { ScreenshotsRefHandle } from "../screenshots/ScreenshotsView";
import type { DownloadsRefHandle } from "../downloads/DownloadsView";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { fetchJson } from "../../services/api";
import type { DistroId } from "../terminal/distroIcons";
import { startRecording, stopRecording } from "../../services/recordingService";
import { useVpnGateway } from "../../hooks/useVpnGateway";
import { SvgPanZoomViewer } from "@bonobo/ui";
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

export function RightPanel() {
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const toggleSettings = useUIStore((s) => s.toggleSettings);
  const [localDistro, setLocalDistro] = useState<DistroId>("unknown");
  const activeTab = useUIStore((s) => s.activeRightTab);
  const setActiveRightTab = useUIStore((s) => s.setActiveRightTab);
  const terminalHasNewOutput = useUIStore((s) => s.terminalHasNewOutput);
  const [knowledgeView, setKnowledgeView] = useState("map");
  const [legendOpen, setLegendOpen] = useState(false);
  const screenshotsRefreshRef = useRef<(() => void) | null>(null);
  const screenshotsHandleRef = useRef<ScreenshotsRefHandle | null>(null);
  const [screenshotCount, setScreenshotCount] = useState(0);
  const [addDownloadOpen, setAddDownloadOpen] = useState(false);
  const downloadsHandleRef = useRef<DownloadsRefHandle | null>(null);
  const [downloadCount, setDownloadCount] = useState(0);
  const kbUploadRef = useRef<(() => void) | null>(null);
  const projectsCreateRef = useRef<(() => void) | null>(null);
  const hiddenTabs = useSettingsStore((s) => s.hiddenTabs);
  const diagramPanelSvg = useUIStore((s) => s.diagramPanelSvg);
  const closeDiagramPanel = useUIStore((s) => s.closeDiagramPanel);
  const recording = useUIStore((s) => s.recording);
  const { proxyActive } = useVpnGateway();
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

  const handleToggleRecording = async () => {
    if (recording) {
      try {
        await stopRecording();
        useUIStore.getState().setRecording(false);
      } catch {
        useUIStore.getState().setRecording(false);
      }
    } else {
      try {
        await startRecording(() => {
          useUIStore.getState().setRecording(false);
        });
        useUIStore.getState().setRecording(true);
      } catch {
        // User cancelled the permission prompt or error
      }
    }
  };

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

  return (
    <Tabs value={activeTab} onChange={(v) => { if (v) { setActiveRightTab(v); if (v !== "diagram") closeDiagramPanel(); } }} classNames={{ root: classes.root, panel: classes.tabPanel }}>
      <Tabs.List className={classes.tabList}>
        <Tabs.Tab value="terminal" leftSection={<IconTerminal size={14} />} className={classes.tab}>
          Terminal
          {terminalHasNewOutput && activeTab !== "terminal" && (
            <span className={classes.activityDot} />
          )}
        </Tabs.Tab>
        {!hiddenTabs.includes("knowledge") && (
          <Tabs.Tab value="knowledge" leftSection={<IconTopologyStar3 size={14} />} className={classes.tab}>
            Graph
          </Tabs.Tab>
        )}
        {!hiddenTabs.includes("downloads") && (
          <Tabs.Tab value="downloads" leftSection={<IconDownload size={14} />} className={classes.tab}>
            Downloads
          </Tabs.Tab>
        )}
        {!hiddenTabs.includes("screenshots") && (
          <Tabs.Tab value="screenshots" leftSection={<IconCamera size={14} />} className={classes.tab}>
            Screenshots
          </Tabs.Tab>
        )}
        {!hiddenTabs.includes("benchmarks") && (
          <Tabs.Tab value="benchmarks" leftSection={<IconGauge size={14} />} className={classes.tab}>
            Benchmarks
          </Tabs.Tab>
        )}
        {!hiddenTabs.includes("kb") && (
          <Tabs.Tab value="kb" leftSection={<IconDatabase size={14} />} className={classes.tab}>
            KB
          </Tabs.Tab>
        )}
        {!hiddenTabs.includes("projects") && (
          <Tabs.Tab value="projects" leftSection={<IconFolderCode size={14} />} className={classes.tab}>
            Projects
          </Tabs.Tab>
        )}
        {diagramPanelSvg && (
          <Tabs.Tab value="diagram" leftSection={<IconChartDots3 size={14} />} className={classes.tab}>
            Diagram
          </Tabs.Tab>
        )}
        <Group gap={4} ml="auto" className={classes.actions}>
          {activeTab === "screenshots" && (
            <>
              <Tooltip label="Delete all screenshots">
                <ActionIcon variant="subtle" size="sm" color="orange" aria-label="Delete all screenshots" disabled={screenshotCount === 0} onClick={() => screenshotsHandleRef.current?.removeAll()}>
                  <IconTrash size={15} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Refresh screenshots">
                <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Refresh screenshots" onClick={() => screenshotsRefreshRef.current?.()}>
                  <IconRefresh size={15} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
            </>
          )}
          {activeTab === "downloads" && (
            <>
              <Tooltip label="Clear all downloads">
                <ActionIcon variant="subtle" size="sm" color="orange" aria-label="Clear all downloads" disabled={downloadCount === 0} onClick={() => downloadsHandleRef.current?.cancelAll()}>
                  <IconTrash size={15} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Add download">
                <ActionIcon variant="subtle" size="sm" color="cyan" aria-label="Add download" onClick={() => setAddDownloadOpen(true)}>
                  <IconFileDownload size={15} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
            </>
          )}
          {activeTab === "kb" && (
            <Tooltip label="Upload document">
              <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Upload document" onClick={() => kbUploadRef.current?.()}>
                <IconUpload size={15} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          )}
          {activeTab === "projects" && (
            <Tooltip label="New project">
              <ActionIcon variant="subtle" size="sm" color="cyan" aria-label="New project" onClick={() => projectsCreateRef.current?.()}>
                <IconPlus size={15} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          )}
          <div className={classes.actionsDivider} />
          <Tooltip label={recording ? "Stop recording" : "Record screen"}>
            <ActionIcon
              variant="subtle"
              size="sm"
              color={recording ? "red" : undefined}
              aria-label={recording ? "Stop recording" : "Record screen"}
              onClick={handleToggleRecording}
              className={recording ? classes.recordingBtn : undefined}
            >
              {recording ? <IconPlayerStop size={15} stroke={1.5} /> : <IconScreenShare size={15} stroke={1.5} />}
            </ActionIcon>
          </Tooltip>
          <Tooltip label={proxyActive ? "VPN proxy: ON" : "VPN proxy: OFF"}>
            <ActionIcon
              variant="subtle"
              size="sm"
              color={proxyActive ? "green" : undefined}
              aria-label="VPN proxy settings"
              onClick={() => {
                useUIStore.setState({ settingsRequestedTab: "general" });
                if (!useUIStore.getState().settingsOpen) toggleSettings();
              }}
              className={proxyActive ? classes.vpnActiveBtn : undefined}
            >
              {proxyActive ? <IconShieldLock size={15} stroke={1.5} /> : <IconShield size={15} stroke={1.5} />}
            </ActionIcon>
          </Tooltip>
          <Tooltip label="ik_llama.cpp Updates">
            <ActionIcon variant="subtle" size="sm" aria-label="Updates" onClick={toggleUpdateModal}>
              <IconDownload size={15} stroke={1.5} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Settings">
            <ActionIcon variant="subtle" size="sm" aria-label="Settings" onClick={toggleSettings}>
              <IconSettings size={15} stroke={1.5} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Tabs.List>

      <Tabs.Panel value="terminal">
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
      </Tabs.Panel>

      {!hiddenTabs.includes("knowledge") && (
        <Tabs.Panel value="knowledge">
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
        </Tabs.Panel>
      )}

      {!hiddenTabs.includes("downloads") && (
        <Tabs.Panel value="downloads">
          <Suspense fallback={loader}>
            <DownloadsView addModalOpen={addDownloadOpen} onAddModalClose={() => setAddDownloadOpen(false)} onHandleRef={downloadsHandleRef} onCountChange={setDownloadCount} />
          </Suspense>
        </Tabs.Panel>
      )}

      {!hiddenTabs.includes("screenshots") && (
        <Tabs.Panel value="screenshots">
          <Suspense fallback={loader}>
            <ScreenshotsView onRefreshRef={screenshotsRefreshRef} onHandleRef={screenshotsHandleRef} onCountChange={setScreenshotCount} />
          </Suspense>
        </Tabs.Panel>
      )}

      {!hiddenTabs.includes("benchmarks") && (
        <Tabs.Panel value="benchmarks">
          <Suspense fallback={loader}>
            <BenchmarkView />
          </Suspense>
        </Tabs.Panel>
      )}

      {!hiddenTabs.includes("kb") && (
        <Tabs.Panel value="kb">
          <Suspense fallback={loader}>
            <KnowledgeBaseView onUploadRef={kbUploadRef} />
          </Suspense>
        </Tabs.Panel>
      )}

      {!hiddenTabs.includes("projects") && (
        <Tabs.Panel value="projects">
          <Suspense fallback={loader}>
            <ProjectsView onCreateRef={projectsCreateRef} />
          </Suspense>
        </Tabs.Panel>
      )}

      {diagramPanelSvg && (
        <Tabs.Panel value="diagram">
          <SvgPanZoomViewer svg={diagramPanelSvg} />
        </Tabs.Panel>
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
        padding="md"
      >
        <UpdatePanel />
      </Modal>
    </Tabs>
  );
}
