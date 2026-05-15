import { memo, type ReactNode } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { IconCloud } from "@tabler/icons-react";
import {
  PolyBrain,
  PolyFile,
  PolyLayerGroup,
  PolyTools,
  PolyGlobe,
  PolySearch,
  PolyPlug,
  PolyClock,
  PolyWindow,
  PolyWrench,
  PolyCode,
  PolyShield,
  PolyChartLine,
  PolyCompass,
} from "./polyIcons";
import type { KMapNodeData, NodeCategory } from "./knowledgeMapData";
import { ModelAvatar } from "../shared/ModelAvatar.js";
import classes from "./KMapNode.module.css";

/* ── Category colors (primary + secondary per category) ── */

const CATEGORY_COLORS: Record<NodeCategory, { primary: string; secondary: string }> = {
  llm:     { primary: "#f59e0b", secondary: "#d97706" },  // amber
  system:  { primary: "#a855f7", secondary: "#7c3aed" },  // violet
  context: { primary: "#3b82f6", secondary: "#2563eb" },  // blue
  tools:   { primary: "#10b981", secondary: "#059669" },  // emerald
  mcp:     { primary: "#06b6d4", secondary: "#0891b2" },  // cyan
};

/* ── Icon registry: maps icon key → poly component renderer ── */

type IconRenderer = (size: number, primary: string, secondary: string) => ReactNode;

const ICON_MAP: Record<string, IconRenderer> = {
  brain:            (s, p, a) => <PolyBrain size={s} primary={p} secondary={a} />,
  "file-description": (s, p, a) => <PolyFile size={s} primary={p} secondary={a} />,
  "stack-2":        (s, p, a) => <PolyLayerGroup size={s} primary={p} secondary={a} />,
  tool:             (s, p, a) => <PolyTools size={s} primary={p} secondary={a} />,
  "list-check":     (s, p, a) => <PolyChartLine size={s} primary={p} secondary={a} />,
  history:          (s, p, a) => <PolyClock size={s} primary={p} secondary={a} />,
  "binary-tree-2":  (s, p, a) => <PolyCompass size={s} primary={p} secondary={a} />,
  "terminal-2":     (s, p, a) => <PolyShield size={s} primary={p} secondary={a} />,
  "vector-bezier-2": (s, p, a) => <PolyCode size={s} primary={p} secondary={a} />,
  "file-analytics":  (s, p, a) => <PolyFile size={s} primary={p} secondary={a} />,
  terminal:         (s, p, a) => <PolyWrench size={s} primary={p} secondary={a} />,
  search:           (s, p, a) => <PolySearch size={s} primary={p} secondary={a} />,
  "device-sd-card": (s, p, a) => <PolyBrain size={s} primary={p} secondary={a} />,
  world:            (s, p, a) => <PolyGlobe size={s} primary={p} secondary={a} />,
  browser:          (s, p, a) => <PolyWindow size={s} primary={p} secondary={a} />,
  "server-2":       (s, p, a) => <PolyShield size={s} primary={p} secondary={a} />,
  plug:             (s, p, a) => <PolyPlug size={s} primary={p} secondary={a} />,
  shield:           (s, p, a) => <PolyShield size={s} primary={p} secondary={a} />,
  robot:            (s, p, a) => <PolyTools size={s} primary={p} secondary={a} />,
  eye:              (s, p, a) => <PolyCompass size={s} primary={p} secondary={a} />,
};

/* ── Status accent (for dot) ── */
const STATUS_ACCENT: Record<string, string> = {
  online: "#14b8a6",
  offline: "#64748b",
  idle: "#3b82f6",
};

function KMapNodeInner({ data }: NodeProps) {
  const d = data as unknown as KMapNodeData;
  const accent = STATUS_ACCENT[d.status] ?? STATUS_ACCENT.idle;
  const isOnline = d.status === "online";
  const catColors = CATEGORY_COLORS[d.category] ?? CATEGORY_COLORS.tools;
  const renderIcon = ICON_MAP[d.icon];

  const isRoot = d.category === "llm";
  const nodeClass = [
    classes.node,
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
    "--dot-color": accent,
    "--cat-color": catColors.primary,
  } as React.CSSProperties;

  return (
    <div className={nodeClass} style={cssVars}>
      {/* Badge — `cloud` renders an icon glyph (used for the remote-model
          marker on the LLM root); any other string renders as literal text. */}
      {d.badge === "cloud" ? (
        <div
          className={`${classes.badge} ${classes.badgeIcon}`}
          style={{ background: catColors.primary }}
          aria-label="Remote model"
          title="Remote model"
        >
          <IconCloud size={10} stroke={2} />
        </div>
      ) : d.badge ? (
        <div className={classes.badge} style={{ background: catColors.primary }}>
          {d.badge}
        </div>
      ) : null}

      {/* Colored square — category indicator (hidden on root, no parent edge) */}
      {!isRoot && (
        <div
          className={classes.colorSquare}
          style={{ background: catColors.primary }}
        />
      )}

      {/* Icon — real model avatar on the root LLM node when avatarAuthor is
          known, otherwise fall back to the category poly-icon. */}
      {isRoot && d.avatarAuthor ? (
        <div className={classes.iconWrap}>
          <ModelAvatar
            avatarAuthor={d.avatarAuthor}
            presetLabel={d.label}
            size={22}
          />
        </div>
      ) : (
        renderIcon && (
          <div className={classes.iconWrap}>
            {renderIcon(isRoot ? 20 : 16, catColors.primary, catColors.secondary)}
          </div>
        )
      )}

      {/* Text block: label + status */}
      <div className={classes.textBlock}>
        <div className={classes.label}>{d.label}</div>
        <div className={classes.statusRow}>
          <div className={dotClass} />
          {d.detailIcon === "cloud" && (
            <IconCloud size={10} stroke={1.6} className={classes.detailIcon} />
          )}
          {d.detail && (
            <span className={classes.detailText}>{d.detail}</span>
          )}
        </div>
      </div>

      {/* Handles — left target (incoming from parent), right source (to children) */}
      <Handle type="target" position={Position.Left} className={classes.handle} />
      <Handle type="source" position={Position.Right} id="st" className={classes.handle} />
    </div>
  );
}

export const KMapNode = memo(KMapNodeInner);
