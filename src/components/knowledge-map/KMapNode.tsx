import { memo, type ComponentType } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Text } from "@mantine/core";
import {
  IconBrain,
  IconFileDescription,
  IconStack2,
  IconTool,
  IconListCheck,
  IconHistory,
  IconBinaryTree2,
  IconTerminal2,
  IconVectorBezier2,
  IconFileAnalytics,
  IconTerminal,
  IconSearch,
  IconDeviceSdCard,
  IconWorld,
  IconBrowser,
  IconServer2,
  IconPlug,
} from "@tabler/icons-react";
import type { KMapNodeData, NodeCategory } from "./knowledgeMapData";
import classes from "./KMapNode.module.css";

/* ── Icon registry ── */
const ICON_MAP: Record<string, ComponentType<{ size?: number; stroke?: number }>> = {
  brain: IconBrain,
  "file-description": IconFileDescription,
  "stack-2": IconStack2,
  tool: IconTool,
  "list-check": IconListCheck,
  history: IconHistory,
  "binary-tree-2": IconBinaryTree2,
  "terminal-2": IconTerminal2,
  "vector-bezier-2": IconVectorBezier2,
  "file-analytics": IconFileAnalytics,
  terminal: IconTerminal,
  search: IconSearch,
  "device-sd-card": IconDeviceSdCard,
  world: IconWorld,
  browser: IconBrowser,
  "server-2": IconServer2,
  plug: IconPlug,
};

/* ── Category colors (for icon tint + subtle bg gradient) ── */
const CATEGORY_COLOR: Record<NodeCategory, string> = {
  llm: "#f59e0b",     // amber
  system: "#a855f7",   // violet
  context: "#3b82f6",  // blue
  tools: "#10b981",    // emerald
  mcp: "#06b6d4",      // cyan
};

/* ── Status accent (for border + dot) ── */
const STATUS_ACCENT: Record<string, string> = {
  online: "#14b8a6",
  offline: "#64748b",
  idle: "#3b82f6",
};

/* ── Category CSS class names ── */
const CATEGORY_CLASS: Record<NodeCategory, string> = {
  llm: classes.catLlm,
  system: classes.catSystem,
  context: classes.catContext,
  tools: classes.catTools,
  mcp: classes.catMcp,
};

function KMapNodeInner({ data }: NodeProps) {
  const d = data as unknown as KMapNodeData;
  const accent = STATUS_ACCENT[d.status] ?? STATUS_ACCENT.idle;
  const isOnline = d.status === "online";
  const catColor = CATEGORY_COLOR[d.category] ?? CATEGORY_COLOR.tools;
  const IconComponent = ICON_MAP[d.icon];

  const isRoot = d.category === "llm";
  const nodeClass = [
    classes.node,
    CATEGORY_CLASS[d.category],
    isRoot && classes.nodeRoot,
    isOnline && classes.nodeOnline,
    d.selected && classes.nodeSelected,
    d.dimmed && classes.dimmed,
  ]
    .filter(Boolean)
    .join(" ");

  const dotClass = [classes.dot, isOnline && classes.dotOnline]
    .filter(Boolean)
    .join(" ");

  const cssVars = {
    "--node-accent": accent,
    "--node-accent-hover": `color-mix(in srgb, ${accent} 40%, transparent)`,
    "--node-accent-glow": `color-mix(in srgb, ${accent} 25%, transparent)`,
    "--dot-color": accent,
    "--cat-color": catColor,
  } as React.CSSProperties;

  return (
    <div className={nodeClass} style={cssVars}>
      {/* Badge (e.g. REMOTE) */}
      {d.badge && (
        <div className={classes.badge} style={{ background: catColor }}>
          {d.badge}
        </div>
      )}

      {/* Icon */}
      {IconComponent && (
        <div className={classes.iconWrap}>
          <IconComponent size={isRoot ? 28 : 22} stroke={1.5} />
        </div>
      )}

      {/* Label */}
      <Text size="xs" fw={500} truncate className={classes.label}>
        {d.label}
      </Text>

      {/* Status row: dot + optional detail */}
      <div className={classes.statusRow}>
        <div className={dotClass} />
        {d.detail && (
          <Text size="10px" className={classes.detailText}>
            {d.detail}
          </Text>
        )}
      </div>

      {/* Handles on all sides for radial edges */}
      <Handle type="target" position={Position.Top} className={classes.handle} />
      <Handle type="target" position={Position.Bottom} id="tb" className={classes.handle} />
      <Handle type="target" position={Position.Left} id="tl" className={classes.handle} />
      <Handle type="target" position={Position.Right} id="tr" className={classes.handle} />
      <Handle type="source" position={Position.Top} id="st" className={classes.handle} />
      <Handle type="source" position={Position.Bottom} id="sb" className={classes.handle} />
      <Handle type="source" position={Position.Left} id="sl" className={classes.handle} />
      <Handle type="source" position={Position.Right} id="sr" className={classes.handle} />
    </div>
  );
}

export const KMapNode = memo(KMapNodeInner);
