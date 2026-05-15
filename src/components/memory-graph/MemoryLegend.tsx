/**
 * Legend for the 3D context view. Shows the exact node-type and link colors
 * used by `memoryGraphRenderers.ts` so the swatches in the UI always agree
 * with what the user sees in the scene.
 *
 * The `@bonobo/ui` library exports a `<MemoryLegend>` too, but that one was
 * authored for the 2D Knowledge Map (categories: llm/system/context/tools/
 * mcp) and renders the wrong content here — hence the host override.
 *
 * Streamlined to two sections: Nodes (type swatches + seed) and Connections
 * (line variants). No status pulses in 3D, so no status section.
 */
import { useState } from "react";
import { IconChevronDown, IconChevronUp, IconLayoutGrid } from "@tabler/icons-react";
import {
  NODE_TYPE_COLORS,
  SEED_NODE_COLOR,
  LINK_TYPE_COLORS,
} from "./memoryGraphRenderers";
import classes from "./MemoryGraphView.module.css";

const NODE_TYPE_ROWS: Array<{ key: keyof typeof NODE_TYPE_COLORS; label: string }> = [
  { key: "user", label: "User" },
  { key: "assistant", label: "Assistant" },
  { key: "system", label: "System" },
  { key: "tool", label: "Tool" },
  { key: "memory", label: "Memory" },
];

const LINK_TYPE_ROWS: Array<{ key: keyof typeof LINK_TYPE_COLORS; label: string }> = [
  { key: "sequence", label: "Sequence" },
  { key: "similarity", label: "Similarity" },
  { key: "memory-link", label: "Memory link" },
];

export function MemoryLegend() {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className={`${classes.legend} ${expanded ? classes.legendExpanded : ""}`}>
      {expanded && (
        <div className={classes.legendBody}>
          <div className={classes.legendTitle}>Nodes</div>
          {NODE_TYPE_ROWS.map(({ key, label }) => (
            <div key={key} className={classes.legendRow}>
              <div
                className={classes.legendDot}
                style={{ background: NODE_TYPE_COLORS[key] }}
              />
              <span className={classes.legendLabel}>{label}</span>
            </div>
          ))}
          <div className={classes.legendRow}>
            <div
              className={classes.legendDot}
              style={{ background: SEED_NODE_COLOR }}
            />
            <span className={classes.legendLabel}>Seed (first turn)</span>
          </div>

          <div className={classes.legendDivider} />

          <div className={classes.legendTitle}>Connections</div>
          {LINK_TYPE_ROWS.map(({ key, label }) => (
            <div key={key} className={classes.legendRow}>
              <div
                className={classes.legendLine}
                style={{ background: LINK_TYPE_COLORS[key] }}
              />
              <span className={classes.legendLabel}>{label}</span>
            </div>
          ))}
        </div>
      )}
      <button
        type="button"
        className={classes.legendToggle}
        onClick={() => setExpanded((v) => !v)}
        title={expanded ? "Collapse legend" : "Expand legend"}
      >
        <IconLayoutGrid size={13} stroke={1.5} />
        <span className={classes.legendToggleLabel}>Legend</span>
        {expanded ? <IconChevronDown size={12} /> : <IconChevronUp size={12} />}
      </button>
    </div>
  );
}
