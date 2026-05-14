// src/components/memory-graph/ContextTreeMemoryGroup.tsx
/**
 * Collapsible group row for memories sharing a parent assistant turn (or
 * the trailing "Unlinked memories" bucket). Mirrors `<ContextTreeRow>`'s
 * 28px header geometry so its trunk + branch stub line up with sibling
 * chat rows. Children render as a nested `<ul>` of `<ContextTreeRow>`s
 * with the same per-row trunk pattern recursively.
 */

import { useRef, useEffect } from "react";
import { IconBrain, IconChevronRight } from "@tabler/icons-react";
import { ContextTreeRow } from "./ContextTreeRow";
import type {
  MemoryGroupItem,
} from "../../hooks/system/useChronologicalTree";
import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import classes from "./ContextTreeMemoryGroup.module.css";

export interface ContextTreeMemoryGroupProps {
  group: MemoryGroupItem;
  open: boolean;
  onToggle: (groupId: string) => void;
  selectedNodeId: string | null;
  onSelect: (node: MemoryGraphNode) => void;
  allNodes: MemoryGraphNode[];
  allLinks: MemoryGraphLink[];
}

export function ContextTreeMemoryGroup({
  group,
  open,
  onToggle,
  selectedNodeId,
  onSelect,
  allNodes,
  allLinks,
}: ContextTreeMemoryGroupProps) {
  const { groupId, parentId, memories, topScore, trimmed } = group;
  const childrenId = `context-tree-group-${groupId}-children`;
  const headerRef = useRef<HTMLButtonElement>(null);
  const label = parentId === null
    ? `Unlinked memories (${memories.length})`
    : `Memories (${memories.length})`;

  // When the group opens, scroll its header into view so the user sees the
  // newly-revealed memories. Matches ContextTreeRow's auto-scroll behavior.
  useEffect(() => {
    if (!open) return;
    const el = headerRef.current;
    if (!el || typeof el.scrollIntoView !== "function") return;
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
  }, [open]);

  const rowClass = [
    classes.row,
    open ? classes.open : "",
    trimmed ? classes.trimmed : "",
  ].filter(Boolean).join(" ");

  return (
    <li
      className={rowClass}
      data-open={open || undefined}
      data-trimmed={trimmed || undefined}
      data-unlinked={parentId === null || undefined}
    >
      <button
        ref={headerRef}
        type="button"
        className={classes.header}
        onClick={() => onToggle(groupId)}
        aria-expanded={open}
        aria-controls={childrenId}
      >
        <span className={classes.chevron} data-open={open || undefined} aria-hidden="true">
          <IconChevronRight size={11} />
        </span>
        <span className={classes.icon}>
          <IconBrain size={12} />
        </span>
        <span className={classes.label}>{label}</span>
        <span className={classes.metaChips}>
          {trimmed && <span className={classes.trimmedChip}>trimmed</span>}
          {topScore !== null && (
            <span className={classes.chip}>{topScore.toFixed(2)}</span>
          )}
        </span>
      </button>

      {open && (
        <ul className={classes.children} id={childrenId}>
          {memories.map((row) => (
            <ContextTreeRow
              key={row.node.id}
              row={row}
              expanded={row.node.id === selectedNodeId}
              onSelect={onSelect}
              allNodes={allNodes}
              allLinks={allLinks}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
