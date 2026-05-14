// src/components/memory-graph/ContextTreeSidebar.tsx
/**
 * Unified top-left context sidebar for the 3D Memory Graph. Replaces the
 * previous `<ConversationSummaryPanel>` + `<MemoryDetailPanel>` split.
 *
 * Tree shape: chronological flat tree built by `useChronologicalTree`,
 * where memories sharing a parent assistant turn collapse under a single
 * `<ContextTreeMemoryGroup>` row (plus one trailing "Unlinked memories"
 * group for orphan memory nodes) so the sidebar stays compact.
 *
 * Group open state is local (not persisted) and derived: a group is
 * effectively open if the user toggled it open OR if its contents include
 * the currently-selected memory. Selection therefore "auto-opens" the
 * containing group with no effect/state-write round-trip.
 */

import { useState } from "react";
import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import { useChronologicalTree } from "../../hooks/system/useChronologicalTree";
import { ContextTreeRow } from "./ContextTreeRow";
import { ContextTreeMemoryGroup } from "./ContextTreeMemoryGroup";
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
  const items = useChronologicalTree({ nodes, links });

  // Manual open state per memory-group. Combined with selection-derived
  // open below — selection wins, but the explicit toggle persists across
  // selection changes once set.
  const [groupOpen, setGroupOpen] = useState<Map<string, boolean>>(() => new Map());

  const toggleGroup = (groupId: string) => {
    setGroupOpen((prev) => {
      const next = new Map(prev);
      next.set(groupId, !next.get(groupId));
      return next;
    });
  };

  if (items.length === 0) return null;

  return (
    <aside className={classes.panel} aria-label="Conversation context">
      <header className={classes.header}>
        <span className={classes.headerIcon} />
        <span className={classes.headerTitle}>Context</span>
      </header>
      <ul className={classes.list}>
        {items.map((item) => {
          if (item.kind === "node") {
            return (
              <ContextTreeRow
                key={item.row.node.id}
                row={item.row}
                expanded={item.row.node.id === selectedNodeId}
                onSelect={onNodeSelect}
                allNodes={nodes}
                allLinks={links}
              />
            );
          }
          const manualOpen = !!groupOpen.get(item.groupId);
          const containsSelected =
            selectedNodeId !== null &&
            item.memories.some((m) => m.node.id === selectedNodeId);
          const open = manualOpen || containsSelected;
          return (
            <ContextTreeMemoryGroup
              key={`group:${item.groupId}`}
              group={item}
              open={open}
              onToggle={toggleGroup}
              selectedNodeId={selectedNodeId}
              onSelect={onNodeSelect}
              allNodes={nodes}
              allLinks={links}
            />
          );
        })}
      </ul>
    </aside>
  );
}
