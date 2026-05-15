import { lazy, Suspense, useState } from "react";
import { IconCube3dSphere, IconTopologyStar3 } from "@tabler/icons-react";
import { Tabs } from "@bonobo/ui";
import { PanelLoading } from "../../shared/PanelLoading";
import classes from "./KnowledgeMemoryPanel.module.css";

const KnowledgeMapView = lazy(() =>
  import("../../knowledge-map/KnowledgeMapView").then((m) => ({ default: m.KnowledgeMapView })),
);
const MemoryGraphView = lazy(() =>
  import("../../memory-graph/MemoryGraphView").then((m) => ({ default: m.MemoryGraphView })),
);

interface KnowledgeMemoryPanelProps {
  activeConversationId: string | null;
}

type GraphView = "map" | "memory";

export function KnowledgeMemoryPanel({ activeConversationId }: KnowledgeMemoryPanelProps) {
  const [view, setView] = useState<GraphView>("map");

  return (
    <div className={classes.root}>
      <Tabs
        value={view}
        onChange={(v) => setView(v as GraphView)}
        variant="subtle"
        className={classes.tabs}
      >
        <Tabs.List>
          <Tabs.Tab value="map" leftSection={<IconTopologyStar3 size={12} />}>
            System Map
          </Tabs.Tab>
          <Tabs.Tab
            value="memory"
            leftSection={<IconCube3dSphere size={12} />}
            disabled={!activeConversationId}
          >
            3D Context
          </Tabs.Tab>
        </Tabs.List>
      </Tabs>
      {/* Body renders the active view only — kept-mounted Tabs.Panel would
          run Three.js / SSE streams for hidden views; the conditional render
          preserves the old unmount behavior and the memoryGraphStore picks
          up state across remounts. */}
      <div className={classes.body}>
        <Suspense fallback={<PanelLoading variant="list" rows={6} />}>
          {view === "map" ? <KnowledgeMapView /> : <MemoryGraphView />}
        </Suspense>
      </div>
    </div>
  );
}
