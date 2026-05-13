// src/components/memory-graph/ContextTreeRow.tsx
/**
 * Single row in the unified context tree. Collapsed: 28px header
 * (icon + label + meta chips + chevron). Expanded: body + meta footer +
 * <ContextTreeConnections>.
 *
 * The collapsed-row header height is fixed at 28px (via
 * --tree-row-header-height) so the branch stub anchored at 14px lines up
 * regardless of expand state.
 */

import { useEffect, useRef, type ReactNode } from "react";
import {
  IconChevronRight,
  IconUser,
  IconRobot,
  IconTool,
  IconBrain,
  IconTerminal2,
} from "@tabler/icons-react";
import { ChatStyleMessageBody } from "@bonobo/ui";
import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import type { TreeRow } from "../../hooks/system/useChronologicalTree";
import { useMemoryBody } from "./useMemoryBody.js";
import { ContextTreeConnections } from "./ContextTreeConnections";
import classes from "./ContextTreeRow.module.css";

export interface ContextTreeRowProps {
  row: TreeRow;
  expanded: boolean;
  onSelect: (node: MemoryGraphNode) => void;
  allNodes: MemoryGraphNode[];
  allLinks: MemoryGraphLink[];
}

function typeIcon(type: MemoryGraphNode["type"]): ReactNode {
  const size = 12;
  switch (type) {
    case "user": return <IconUser size={size} />;
    case "assistant": return <IconRobot size={size} />;
    case "tool": return <IconTool size={size} />;
    case "memory": return <IconBrain size={size} />;
    case "system": return <IconTerminal2 size={size} />;
  }
}

function previewLabel(node: MemoryGraphNode): string {
  const max = 70;
  const text = node.label || "";
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function formatRelative(ms: number | undefined): string {
  if (ms == null) return "";
  const delta = Date.now() - ms;
  if (delta < 60_000) return "now";
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h`;
  return `${Math.floor(delta / 86_400_000)}d`;
}

export function ContextTreeRow({ row, expanded, onSelect, allNodes, allLinks }: ContextTreeRowProps) {
  const { node, unlinked, trimmed } = row;
  const bodyId = `context-tree-row-${node.id}-body`;
  const headerRef = useRef<HTMLButtonElement>(null);

  // Lazy memory body (only fetched when the row is expanded AND it's a memory).
  const pointId = expanded && node.type === "memory"
    ? (node as { pointId?: string }).pointId ?? null
    : null;
  const memBody = useMemoryBody(pointId);

  // Auto-scroll the row header into view when it becomes selected/expanded.
  useEffect(() => {
    if (!expanded) return;
    const el = headerRef.current;
    if (!el || typeof el.scrollIntoView !== "function") return;
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
  }, [expanded]);

  const rowClass = [
    classes.row,
    expanded ? classes.expanded : "",
    trimmed ? classes.trimmed : "",
  ].filter(Boolean).join(" ");

  return (
    <li
      className={rowClass}
      data-expanded={expanded || undefined}
      data-trimmed={trimmed || undefined}
      data-unlinked={unlinked || undefined}
    >
      <button
        ref={headerRef}
        type="button"
        className={classes.header}
        onClick={() => onSelect(node)}
        aria-expanded={expanded}
        aria-controls={bodyId}
      >
        <span className={classes.chevron} data-open={expanded || undefined} aria-hidden="true">
          <IconChevronRight size={11} />
        </span>
        <span className={classes.icon}>{typeIcon(node.type)}</span>
        <span className={classes.label} title={node.label}>{previewLabel(node)}</span>
        <span className={classes.metaChips}>
          {unlinked && <span className={classes.unlinkedChip}>unlinked</span>}
          {node.type === "memory" && typeof (node as { score?: unknown }).score === "number" && (
            <span className={classes.chip}>
              {((node as unknown as { score: number }).score).toFixed(2)}
            </span>
          )}
          {node.type === "assistant" && node.generationMs != null && (
            <span className={classes.chip}>{Math.round(node.generationMs)}ms</span>
          )}
          {node.timestamp != null && (
            <span className={classes.chip}>{formatRelative(node.timestamp)}</span>
          )}
        </span>
      </button>

      {expanded && (
        <div className={classes.body} data-expanded-body id={bodyId}>
          {renderBody(node, memBody)}
          {renderMetaFooter(node)}
          <ContextTreeConnections
            node={node}
            nodes={allNodes}
            links={allLinks}
            onSelect={onSelect}
          />
        </div>
      )}
    </li>
  );
}

function renderBody(node: MemoryGraphNode, memBody: ReturnType<typeof useMemoryBody>): ReactNode {
  if (node.type === "user" || node.type === "assistant") {
    if (!node.fullContent) return <BodyText text="(no content)" dim />;
    return <ChatStyleMessageBody role={node.type} text={node.fullContent} maxHeight={320} />;
  }
  if (node.type === "tool") {
    return <BodyText text={node.fullContent || node.label} mono />;
  }
  if (node.type === "memory") {
    if (memBody.loading) return <BodyText text="Loading…" dim />;
    if (memBody.data) return <BodyText text={memBody.data.content} mono />;
    if (memBody.error) return <BodyText text={`(${memBody.error})`} dim />;
    if (node.fullContent) return <BodyText text={node.fullContent} mono />;
    return <BodyText text={node.label} dim />;
  }
  // system
  return <BodyText text={node.fullContent || node.label} mono />;
}

function renderMetaFooter(node: MemoryGraphNode): ReactNode {
  const parts: string[] = [];
  if (node.type === "assistant") {
    if (node.generationMs != null) parts.push(`gen ${Math.round(node.generationMs)}ms`);
    if (node.stepCount != null) parts.push(`step ${node.stepCount}`);
  }
  if (node.type === "memory") {
    const pid = (node as { pointId?: string }).pointId;
    if (pid) parts.push(`id ${pid.slice(0, 8)}`);
  }
  if (node.timestamp != null) parts.push(new Date(node.timestamp).toLocaleString());
  if (parts.length === 0) return null;
  return <div className={classes.metaFooter}>{parts.join(" · ")}</div>;
}

function BodyText({ text, dim = false, mono = false }: { text: string; dim?: boolean; mono?: boolean }) {
  return (
    <div
      className={[
        classes.bodyText,
        mono ? classes.bodyMono : "",
        dim ? classes.bodyDim : "",
      ].filter(Boolean).join(" ")}
    >
      {text}
    </div>
  );
}
