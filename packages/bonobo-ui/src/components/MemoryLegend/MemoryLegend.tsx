import { useState } from "react";
import { IconMap, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { NODE_COLORS, NODE_TYPE_LABELS, LINK_TYPE_LABELS } from "../../utils/memoryGraphData";
import type { MemoryGraphNode, MemoryGraphLink } from "../../utils/memoryGraphData";
import classes from "./MemoryGraphView.module.css";

export function MemoryLegend() {
  const [expanded, setExpanded] = useState(false);

  const nodeTypes: Array<{ type: MemoryGraphNode["type"]; color: string; shape: string }> = [
    { type: "system", color: NODE_COLORS.system, shape: "\u25C7" },   // diamond
    { type: "user", color: NODE_COLORS.user, shape: "\u25A0" },       // square
    { type: "assistant", color: NODE_COLORS.assistant, shape: "\u25CF" }, // circle
    { type: "tool", color: NODE_COLORS.tool, shape: "\u25CB" },       // ring
    { type: "memory", color: NODE_COLORS.memory, shape: "\u2B23" },   // hexagon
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
          {nodeTypes.map(({ type, color, shape }) => (
            <div key={type} className={classes.legendRow}>
              <span className={classes.legendShape} style={{ color }}>{shape}</span>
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
