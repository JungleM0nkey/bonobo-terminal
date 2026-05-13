/**
 * Nested mini sub-tree rendered under an expanded `<ContextTreeRow>`'s
 * meta footer. Lists prev/next sequence neighbors (chat) or top similarity
 * neighbors (memory). Click → select.
 */

import { useMemo } from "react";
import { IconArrowUp, IconArrowDown, IconLink } from "@tabler/icons-react";
import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import { deriveConnections, type Connection } from "./contextTreeConnections.js";
import classes from "./ContextTreeConnections.module.css";

export interface ContextTreeConnectionsProps {
  node: MemoryGraphNode;
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
  onSelect: (node: MemoryGraphNode) => void;
}

function kindIcon(kind: Connection["kind"]) {
  if (kind === "prev") return <IconArrowUp size={11} />;
  if (kind === "next") return <IconArrowDown size={11} />;
  return <IconLink size={11} />;
}

function labelFor(c: Connection): string {
  const preview = c.node.label.length > 50 ? c.node.label.slice(0, 50) + "…" : c.node.label;
  if (c.kind === "similar" && c.similarity != null) {
    return `${preview} · ${c.similarity.toFixed(2)}`;
  }
  return preview;
}

export function ContextTreeConnections({ node, nodes, links, onSelect }: ContextTreeConnectionsProps) {
  const connections = useMemo(() => deriveConnections(node, nodes, links), [node, nodes, links]);
  if (connections.length === 0) return null;

  return (
    <div className={classes.subTree}>
      <div className={classes.subTreeHeader}>Connections</div>
      <ul className={classes.subList}>
        {connections.map((c) => (
          <li key={`${c.kind}:${c.node.id}`} className={classes.subRow}>
            <button
              type="button"
              className={classes.subRowButton}
              onClick={() => onSelect(c.node)}
              title={c.node.label}
            >
              <span className={classes.subRowIcon}>{kindIcon(c.kind)}</span>
              <span className={classes.subRowLabel}>{labelFor(c)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
