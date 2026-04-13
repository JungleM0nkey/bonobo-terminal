import type { ReactNode } from "react";
import { IconX, IconRefresh } from "@tabler/icons-react";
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
} from "../PolyIcons/PolyIcons";
import type { KMapNodeData, NodeCategory } from "../../utils/knowledgeMapData";
import { CATEGORY_COLOR } from "../KMapLegend/KMapLegend";
import classes from "./KnowledgeMapView.module.css";

/* ── Category color pairs ── */
const CATEGORY_COLORS: Record<NodeCategory, { primary: string; secondary: string }> = {
  llm:     { primary: "#f59e0b", secondary: "#d97706" },
  system:  { primary: "#a855f7", secondary: "#7c3aed" },
  context: { primary: "#3b82f6", secondary: "#2563eb" },
  tools:   { primary: "#10b981", secondary: "#059669" },
  mcp:     { primary: "#06b6d4", secondary: "#0891b2" },
};

/* ── Icon registry (same keys as KMapNode) ── */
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
};

const STATUS_LABEL: Record<string, string> = {
  online: "Online",
  idle: "Idle",
  offline: "Offline",
};

export function KMapDetailPanel({
  nodeData,
  onClose,
  onRefresh,
}: {
  nodeData: KMapNodeData;
  onClose: () => void;
  onRefresh?: () => void;
}) {
  const catColor = CATEGORY_COLOR[nodeData.category] ?? "#64748b";
  const catColors = CATEGORY_COLORS[nodeData.category] ?? CATEGORY_COLORS.tools;
  const renderIcon = ICON_MAP[nodeData.icon];
  const statusColor =
    nodeData.status === "online" ? "#14b8a6" :
    nodeData.status === "idle" ? "#3b82f6" : "#64748b";

  return (
    <div className={classes.detailPanel}>
      {onRefresh && (
        <button className={classes.detailRefresh} onClick={onRefresh} title="Refresh">
          <IconRefresh size={14} />
        </button>
      )}
      <button className={classes.detailClose} onClick={onClose} title="Close">
        <IconX size={14} />
      </button>

      <div className={classes.detailHeader}>
        <div
          className={classes.detailIconWrap}
          style={{ background: `color-mix(in srgb, ${catColor} 15%, transparent)` }}
        >
          {renderIcon && renderIcon(22, catColors.primary, catColors.secondary)}
        </div>
        <div className={classes.detailHeaderText}>
          <div className={classes.detailTitle}>
            {nodeData.label}
            {nodeData.badge && (
              <span className={classes.detailBadge} style={{ background: catColor }}>
                {nodeData.badge}
              </span>
            )}
          </div>
          <div className={classes.detailStatus} style={{ color: statusColor }}>
            <span className={classes.detailStatusDot} style={{ background: statusColor }} />
            {STATUS_LABEL[nodeData.status] ?? nodeData.status}
            {nodeData.detail && (
              <span className={classes.detailStatusDetail}>
                {nodeData.detail}
              </span>
            )}
          </div>
        </div>
      </div>

      {nodeData.description && (
        <>
          <div className={classes.detailSeparator} />
          <div className={classes.detailDescription}>{nodeData.description}</div>
        </>
      )}

      {nodeData.items && nodeData.items.length > 0 && (() => {
        // If most items have "key: value" format, render as table; otherwise bullet list
        const kvItems = nodeData.items.map((item) => {
          const idx = item.indexOf(": ");
          return idx > 0 ? { key: item.slice(0, idx), value: item.slice(idx + 2) } : null;
        });
        const isTable = kvItems.filter(Boolean).length > nodeData.items.length / 2;

        return (
          <>
            <div className={classes.detailSeparator} />
            <div className={classes.detailItemsLabel}>
              {nodeData.category === "mcp" ? "Tools" : isTable ? "Details" : "Components"}
            </div>
            {isTable ? (
              <table className={classes.detailTable}>
                <tbody>
                  {nodeData.items.map((item, i) => {
                    const kv = kvItems[i];
                    return kv ? (
                      <tr key={i}>
                        <td>{kv.key}</td>
                        <td>{kv.value}</td>
                      </tr>
                    ) : (
                      <tr key={i}>
                        <td colSpan={2}>{item}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <ul
                className={classes.detailItemsList}
                style={{ "--panel-cat-color": catColor } as React.CSSProperties}
              >
                {nodeData.items.map((item, i) => (
                  <li key={i} className={classes.detailItem}>{item}</li>
                ))}
              </ul>
            )}
          </>
        );
      })()}
    </div>
  );
}
