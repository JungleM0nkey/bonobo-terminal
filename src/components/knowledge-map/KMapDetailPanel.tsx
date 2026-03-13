import type { ComponentType } from "react";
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
  IconX,
} from "@tabler/icons-react";
import type { KMapNodeData } from "./knowledgeMapData";
import { CATEGORY_COLOR } from "./KMapLegend";
import classes from "./KnowledgeMapView.module.css";

export const ICON_MAP: Record<string, ComponentType<{ size?: number; stroke?: number }>> = {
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

const STATUS_LABEL: Record<string, string> = {
  online: "Online",
  idle: "Idle",
  offline: "Offline",
};

export function KMapDetailPanel({
  nodeData,
  onClose,
}: {
  nodeData: KMapNodeData;
  onClose: () => void;
}) {
  const IconComponent = ICON_MAP[nodeData.icon];
  const catColor = CATEGORY_COLOR[nodeData.category] ?? "#64748b";
  const statusColor =
    nodeData.status === "online" ? "#14b8a6" :
    nodeData.status === "idle" ? "#3b82f6" : "#64748b";

  return (
    <div className={classes.detailPanel}>
      <button className={classes.detailClose} onClick={onClose} title="Close">
        <IconX size={14} />
      </button>

      <div className={classes.detailHeader}>
        <div
          className={classes.detailIconWrap}
          style={{ background: `color-mix(in srgb, ${catColor} 15%, transparent)`, color: catColor }}
        >
          {IconComponent && <IconComponent size={22} stroke={1.5} />}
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

      {nodeData.items && nodeData.items.length > 0 && (
        <>
          <div className={classes.detailSeparator} />
          <div className={classes.detailItemsLabel}>
            {nodeData.category === "mcp" ? "Tools" : "Components"}
          </div>
          <ul
            className={classes.detailItemsList}
            style={{ "--panel-cat-color": catColor } as React.CSSProperties}
          >
            {nodeData.items.map((item, i) => (
              <li key={i} className={classes.detailItem}>{item}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
