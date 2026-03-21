import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Tabs, Loader, Text, ActionIcon, Tooltip, Group } from "@mantine/core";
import { IconTerminal, IconTopologyStar3, IconSettings, IconDownload, IconCamera, IconRefresh, IconFileDownload, IconChartDots3, IconBrain, IconMap, IconTrash, IconGauge, IconDatabase } from "@tabler/icons-react";
import type { ScreenshotsRefHandle } from "../screenshots/ScreenshotsView";
import { useAppStore } from "../../stores/appStore";
import { apiFetch } from "../../services/api";
import { ThemeToggle } from "../settings/ThemeToggle";
import type { DistroId } from "../terminal/distroIcons";
import { DiagramPanelView } from "../diagram/DiagramPanelView";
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

export function RightPanel() {
  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const toggleSettings = useAppStore((s) => s.toggleSettings);
  const [localDistro, setLocalDistro] = useState<DistroId>("unknown");
  const activeTab = useAppStore((s) => s.activeRightTab);
  const setActiveRightTab = useAppStore((s) => s.setActiveRightTab);
  const terminalHasNewOutput = useAppStore((s) => s.terminalHasNewOutput);
  const [knowledgeView, setKnowledgeView] = useState("map");
  const [legendOpen, setLegendOpen] = useState(false);
  const screenshotsRefreshRef = useRef<(() => void) | null>(null);
  const screenshotsHandleRef = useRef<ScreenshotsRefHandle | null>(null);
  const [screenshotCount, setScreenshotCount] = useState(0);
  const [addDownloadOpen, setAddDownloadOpen] = useState(false);
  const diagramPanelSvg = useAppStore((s) => s.diagramPanelSvg);
  const closeDiagramPanel = useAppStore((s) => s.closeDiagramPanel);

  useEffect(() => {
    apiFetch("/api/system/distro")
      .then((r) => r.json())
      .then((data: { distro: string }) => {
        setLocalDistro((data.distro as DistroId) || "unknown");
      })
      .catch(() => {});
  }, []);

  // Auto-refresh screenshots when switching to that tab
  useEffect(() => {
    if (activeTab === "screenshots") {
      screenshotsRefreshRef.current?.();
    }
  }, [activeTab]);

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
        <Tabs.Tab value="knowledge" leftSection={<IconTopologyStar3 size={14} />} className={classes.tab}>
          Knowledge
        </Tabs.Tab>
        <Tabs.Tab value="downloads" leftSection={<IconDownload size={14} />} className={classes.tab}>
          Downloads
        </Tabs.Tab>
        <Tabs.Tab value="screenshots" leftSection={<IconCamera size={14} />} className={classes.tab}>
          Screenshots
        </Tabs.Tab>
        <Tabs.Tab value="benchmarks" leftSection={<IconGauge size={14} />} className={classes.tab}>
          Benchmarks
        </Tabs.Tab>
        <Tabs.Tab value="kb" leftSection={<IconDatabase size={14} />} className={classes.tab}>
          KB
        </Tabs.Tab>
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
            <Tooltip label="Add download">
              <ActionIcon variant="subtle" size="sm" color="cyan" aria-label="Add download" onClick={() => setAddDownloadOpen(true)}>
                <IconFileDownload size={15} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          )}
          <div className={classes.actionsDivider} />
          <Tooltip label="Settings">
            <ActionIcon variant="subtle" size="sm" aria-label="Settings" onClick={toggleSettings}>
              <IconSettings size={15} stroke={1.5} />
            </ActionIcon>
          </Tooltip>
          <ThemeToggle />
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

      <Tabs.Panel value="downloads">
        <Suspense fallback={loader}>
          <DownloadsView addModalOpen={addDownloadOpen} onAddModalClose={() => setAddDownloadOpen(false)} />
        </Suspense>
      </Tabs.Panel>

      <Tabs.Panel value="screenshots">
        <Suspense fallback={loader}>
          <ScreenshotsView onRefreshRef={screenshotsRefreshRef} onHandleRef={screenshotsHandleRef} onCountChange={setScreenshotCount} />
        </Suspense>
      </Tabs.Panel>

      <Tabs.Panel value="benchmarks">
        <Suspense fallback={loader}>
          <BenchmarkView />
        </Suspense>
      </Tabs.Panel>

      <Tabs.Panel value="kb" className={classes.tabPanel}>
        <Suspense fallback={loader}>
          <KnowledgeBaseView />
        </Suspense>
      </Tabs.Panel>

      {diagramPanelSvg && (
        <Tabs.Panel value="diagram">
          <DiagramPanelView svg={diagramPanelSvg} />
        </Tabs.Panel>
      )}
    </Tabs>
  );
}
