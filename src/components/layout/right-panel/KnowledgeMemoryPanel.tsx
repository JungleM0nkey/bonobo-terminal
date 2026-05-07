import { lazy, Suspense, useState } from "react";
import { IconBrain, IconMap, IconTopologyStar3 } from "@tabler/icons-react";
import { PanelLoading } from "../../shared/PanelLoading";
import classes from "./KnowledgeMemoryPanel.module.css";

const KnowledgeMapView = lazy(() =>
  import("../../knowledge-map/KnowledgeMapView").then((m) => ({ default: m.KnowledgeMapView })),
);
const MemoryGraphView = lazy(() =>
  import("../../memory-graph/MemoryGraphView").then((m) => ({ default: m.MemoryGraphView })),
);

interface KnowledgeMemoryPanelProps {
  // Memory view requires an active conversation; without one the toggle
  // button is disabled.
  activeConversationId: string | null;
}

export function KnowledgeMemoryPanel({ activeConversationId }: KnowledgeMemoryPanelProps) {
  const [view, setView] = useState<"map" | "memory">("map");
  const [legendOpen, setLegendOpen] = useState(false);

  return (
    <div className={classes.root}>
      <Suspense fallback={<PanelLoading variant="list" rows={6} />}>
        {view === "map" ? <KnowledgeMapView legendOpen={legendOpen} /> : <MemoryGraphView />}
      </Suspense>
      <div className={`${classes.toolbar} ${legendOpen ? classes.toolbarExpanded : ""}`}>
        <button
          className={`${classes.btn} ${view === "map" ? classes.btnActive : ""}`}
          onClick={() => setView("map")}
          title="Map"
        >
          <IconTopologyStar3 size={13} stroke={1.5} />
          Map
        </button>
        <button
          className={`${classes.btn} ${view === "memory" ? classes.btnActive : ""} ${!activeConversationId ? classes.btnDisabled : ""}`}
          onClick={() => activeConversationId && setView("memory")}
          title={activeConversationId ? "Memory" : "Start a conversation first"}
        >
          <IconBrain size={13} stroke={1.5} />
          Memory
        </button>
        {view === "map" && (
          <button
            className={`${classes.btn} ${legendOpen ? classes.btnActive : ""}`}
            onClick={() => setLegendOpen((v) => !v)}
            title={legendOpen ? "Hide legend" : "Show legend"}
          >
            <IconMap size={13} stroke={1.5} />
            Legend
          </button>
        )}
      </div>
    </div>
  );
}
