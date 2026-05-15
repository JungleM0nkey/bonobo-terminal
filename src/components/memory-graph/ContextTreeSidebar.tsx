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
 *
 * The sidebar header is a clickable affordance that collapses the panel
 * to a thin 28px rail so the user can claim the freed canvas space without
 * losing access to the tree (re-clicks expand).
 */

import { useMemo, useState } from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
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
  const [collapsed, setCollapsed] = useState(false);

  const toggleGroup = (groupId: string) => {
    setGroupOpen((prev) => {
      const next = new Map(prev);
      next.set(groupId, !next.get(groupId));
      return next;
    });
  };

  // Live counts for the header — turn count == chat-row entries (user +
  // assistant); memory count sums every memory across all groups (incl.
  // the trailing "unlinked" bucket). Memo so a hovered tree row doesn't
  // re-traverse the items list on every mouse-move.
  const counts = useMemo(() => {
    let turns = 0;
    let memories = 0;
    for (const item of items) {
      if (item.kind === "node") turns += 1;
      else memories += item.memories.length;
    }
    return { turns, memories };
  }, [items]);

  if (items.length === 0) return null;

  return (
    <aside
      className={classes.panel}
      data-collapsed={collapsed || undefined}
      aria-label="Conversation context"
    >
      <button
        type="button"
        className={classes.header}
        onClick={() => setCollapsed((v) => !v)}
        aria-expanded={!collapsed}
        aria-label={collapsed ? "Expand context sidebar" : "Collapse context sidebar"}
        title={collapsed ? "Expand context sidebar" : "Collapse context sidebar"}
      >
        <span className={classes.headerIcon} aria-hidden="true" />
        <span className={classes.headerTitle}>Context</span>
        {!collapsed && (
          <span className={classes.headerCounts} aria-hidden="true">
            <span>{counts.turns} turns</span>
            <span className={classes.headerCountsSep}>·</span>
            <span>{counts.memories} memories</span>
          </span>
        )}
        <span className={classes.headerChevron} aria-hidden="true">
          {collapsed ? <IconChevronRight size={11} /> : <IconChevronLeft size={11} />}
        </span>
      </button>
      {!collapsed && (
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
      )}
    </aside>
  );
}
