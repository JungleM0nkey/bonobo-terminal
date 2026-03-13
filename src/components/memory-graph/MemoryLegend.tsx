import { useState } from "react";
import { IconMap, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { NODE_COLORS, NODE_TYPE_LABELS, LINK_TYPE_LABELS } from "./memoryGraphData";
import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import classes from "./MemoryGraphView.module.css";

export function MemoryLegend() {
  const [expanded, setExpanded] = useState(false);

  const nodeTypes: Array<{ type: MemoryGraphNode["type"]; color: string }> = [
    { type: "system", color: NODE_COLORS.system },
    { type: "user", color: NODE_COLORS.user },
    { type: "assistant", color: NODE_COLORS.assistant },
    { type: "tool", color: NODE_COLORS.tool },
    { type: "memory", color: NODE_COLORS.memory },
  ];

  const linkTypes: Array<{ type: MemoryGraphLink["type"]; color: string }> = [
    { type: "sequence", color: "rgba(100,116,139,0.5)" },
    { type: "similarity", color: "rgba(245,158,11,0.8)" },
    { type: "memory-link", color: "rgba(6,182,212,0.7)" },
  ];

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
          <div className={classes.legendTitle}>Nodes</div>
          {nodeTypes.map(({ type, color }) => (
            <div key={type} className={classes.legendRow}>
              <div className={classes.legendDot} style={{ background: color }} />
              <span className={classes.legendLabel}>{NODE_TYPE_LABELS[type]}</span>
            </div>
          ))}
          <div className={classes.legendRow}>
            <div className={classes.legendGhostDot} />
            <span className={classes.legendLabel}>Trimmed (dropped)</span>
          </div>
          <div className={classes.legendDivider} />
          <div className={classes.legendTitle}>Links</div>
          {linkTypes.map(({ type, color }) => (
            <div key={type} className={classes.legendRow}>
              <div className={classes.legendLine} style={{ background: color }} />
              <span className={classes.legendLabel}>{LINK_TYPE_LABELS[type]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
