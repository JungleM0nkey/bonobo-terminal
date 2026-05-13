// src/components/memory-graph/ContextTreeSidebar.tsx
/**
 * Unified top-left context sidebar for the 3D Memory Graph. Replaces the
 * previous `<ConversationSummaryPanel>` + `<MemoryDetailPanel>` split.
 *
 * Tree shape: pure chronological flat tree built by `useChronologicalTree`.
 * Selection IS expansion — only the row whose node matches
 * `selectedNodeId` is expanded. No independent open/closed state.
 */

import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import { useChronologicalTree } from "../../hooks/system/useChronologicalTree";
import { ContextTreeRow } from "./ContextTreeRow";
import classes from "./ContextTreeSidebar.module.css";

export interface ContextTreeSidebarProps {
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
  selectedNodeId: string | null;
  onNodeSelect: (node: MemoryGraphNode) => void;
}

export function ContextTreeSidebar({
  nodes,
  links,
  selectedNodeId,
  onNodeSelect,
}: ContextTreeSidebarProps) {
  // `useChronologicalTree` is named for spec consistency but is a pure
  // function — call directly. The sort is O(n log n) over the conversation
  // node set (typically < 200), cheap to redo per render. `useMemo` is
  // omitted to avoid eslint-react-hooks false positives on the
  // hook-named-but-not-a-hook util.
  const rows = useChronologicalTree({ nodes, links });
  if (rows.length === 0) return null;

  return (
    <aside className={classes.panel} aria-label="Conversation context">
      <header className={classes.header}>
        <span className={classes.headerIcon} />
        <span className={classes.headerTitle}>Context</span>
      </header>
      <ul className={classes.list}>
        {rows.map((row) => (
          <ContextTreeRow
            key={row.node.id}
            row={row}
            expanded={row.node.id === selectedNodeId}
            onSelect={onNodeSelect}
            allNodes={nodes}
            allLinks={links}
          />
        ))}
      </ul>
    </aside>
  );
}
