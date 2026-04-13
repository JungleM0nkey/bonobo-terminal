import {
  IconUser,
  IconRobot,
  IconTool,
  IconShieldLock,
  IconBrain,
  IconX,
} from "@tabler/icons-react";
import { NODE_COLORS, NODE_TYPE_LABELS } from "../../utils/memoryGraphData";
import type { MemoryGraphNode } from "../../utils/memoryGraphData";
import classes from "./MemoryGraphView.module.css";

const ROLE_ICONS: Record<MemoryGraphNode["type"], typeof IconUser> = {
  system: IconShieldLock,
  user: IconUser,
  assistant: IconRobot,
  tool: IconTool,
  memory: IconBrain,
};

export function MemoryDetailPanel({
  node,
  onClose,
}: {
  node: MemoryGraphNode;
  onClose: () => void;
}) {
  const color = NODE_COLORS[node.type] ?? "#64748b";
  const Icon = ROLE_ICONS[node.type] ?? IconUser;

  return (
    <div className={classes.detailPanel}>
      <button className={classes.detailClose} onClick={onClose} title="Close">
        <IconX size={14} />
      </button>

      <div className={classes.detailHeader}>
        <div
          className={classes.detailIconWrap}
          style={{ background: `color-mix(in srgb, ${color} 15%, transparent)`, color }}
        >
          <Icon size={20} stroke={1.5} />
        </div>
        <div className={classes.detailHeaderText}>
          <div className={classes.detailTitle}>
            {NODE_TYPE_LABELS[node.type]}
            {!node.kept && node.type !== "memory" && (
              <span className={classes.detailBadge} style={{ background: "#64748b" }}>
                TRIMMED
              </span>
            )}
          </div>
        </div>
      </div>

      <div className={classes.detailMeta}>
        {node.tokens > 0 && (
          <span className={classes.detailMetaItem}>{node.tokens} tokens</span>
        )}
        {node.relevance > 0 && (
          <span className={classes.detailMetaItem}>
            Relevance: {(node.relevance * 100).toFixed(0)}%
          </span>
        )}
        {node.groupIndex >= 0 && (
          <span className={classes.detailMetaItem}>Group #{node.groupIndex}</span>
        )}
      </div>

      {node.relevance > 0 && (
        <>
          <div className={classes.detailSeparator} />
          <div className={classes.detailRelevanceBar}>
            <div
              className={classes.detailRelevanceFill}
              style={{ width: `${Math.round(node.relevance * 100)}%` }}
            />
          </div>
        </>
      )}

      {node.fullContent && (
        <>
          <div className={classes.detailSeparator} />
          <div className={classes.detailContent}>{node.fullContent}</div>
        </>
      )}
    </div>
  );
}
