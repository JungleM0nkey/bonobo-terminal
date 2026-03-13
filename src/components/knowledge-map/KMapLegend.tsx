import { useState } from "react";
import { IconMap, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import type { NodeCategory } from "./knowledgeMapData";
import classes from "./KnowledgeMapView.module.css";

export const CATEGORY_COLOR: Record<NodeCategory, string> = {
  llm: "#f59e0b",
  system: "#a855f7",
  context: "#3b82f6",
  tools: "#10b981",
  mcp: "#06b6d4",
};

export const CATEGORY_LABEL: Record<NodeCategory, string> = {
  llm: "Language Model",
  system: "System",
  context: "Context",
  tools: "Tools",
  mcp: "MCP",
};

export function KMapLegend() {
  const [expanded, setExpanded] = useState(false);
  const categories: NodeCategory[] = ["llm", "system", "context", "tools", "mcp"];

  return (
    <div className={`${classes.legend} ${expanded ? classes.legendExpanded : ""}`}>
      <button
        className={classes.legendToggle}
        onClick={() => setExpanded((v) => !v)}
        title={expanded ? "Collapse legend" : "Expand legend"}
      >
        <IconMap size={13} stroke={1.5} />
        <span className={classes.legendToggleLabel}>Legend</span>
        {expanded ? <IconChevronUp size={12} /> : <IconChevronDown size={12} />}
      </button>
      {expanded && (
        <div className={classes.legendBody}>
          <div className={classes.legendTitle}>Status</div>
          <div className={classes.legendRow}>
            <div className={`${classes.legendDot} ${classes.legendDotOnline}`} />
            <span className={classes.legendLabel}>Online</span>
          </div>
          <div className={classes.legendRow}>
            <div className={`${classes.legendDot} ${classes.legendDotIdle}`} />
            <span className={classes.legendLabel}>Idle</span>
          </div>
          <div className={classes.legendRow}>
            <div className={`${classes.legendDot} ${classes.legendDotOffline}`} />
            <span className={classes.legendLabel}>Offline</span>
          </div>
          <div className={classes.legendDivider} />
          <div className={classes.legendTitle}>Category</div>
          {categories.map((cat) => (
            <div key={cat} className={classes.legendCatRow}>
              <div
                className={classes.legendCatSwatch}
                style={{ background: CATEGORY_COLOR[cat] }}
              />
              <span className={classes.legendLabel}>{CATEGORY_LABEL[cat]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
