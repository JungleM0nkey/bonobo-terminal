import { useState, useEffect, useCallback } from "react";
import { fetchJson } from "../../../services/api";
import { useUIStore } from "../../../stores/uiStore.js";
import classes from "./ToolBudgetBar.module.css";

interface LastToolSelection {
  triggersFired: string[];
  toolCount: number;
  toolCap: number;
  mcpToolsCount: number;
  discoverableCount: number;
}

interface KnowledgeMapResponse {
  lastToolSelection: LastToolSelection | null;
}

interface ToolBudgetBarProps {
  onTriggersLoaded?: (triggers: string[]) => void;
}

/** Default local-mode cap (`min(16, eligible)` in toolRouter). Used as the
 *  placeholder denominator until the first chat run reports a real cap. */
const DEFAULT_LOCAL_CAP = 16;

export function ToolBudgetBar({ onTriggersLoaded }: ToolBudgetBarProps) {
  const [selection, setSelection] = useState<LastToolSelection | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const data = await fetchJson<KnowledgeMapResponse>("/api/system/knowledge-map");
      if (data) {
        setSelection(data.lastToolSelection ?? null);
        if (data.lastToolSelection) {
          onTriggersLoaded?.(data.lastToolSelection.triggersFired);
        }
      }
    } catch (e) {
      console.debug("[ToolBudgetBar] failed to fetch:", e);
    }
  }, [onTriggersLoaded]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Refresh after each message response
  const messageCompleteSeq = useUIStore((s) => s.messageCompleteSeq);
  useEffect(() => {
    if (messageCompleteSeq > 0) {
      fetchData();
    }
  }, [messageCompleteSeq, fetchData]);

  const hasSelection = selection !== null;
  const cap = selection?.toolCap ?? DEFAULT_LOCAL_CAP;
  const count = selection?.toolCount ?? 0;
  const pct = cap > 0 && hasSelection ? Math.round((count / cap) * 100) : 0;
  const isFull = hasSelection && count >= cap;
  const isNearFull = hasSelection && pct >= 80 && !isFull;

  // Deduplicate triggers
  const triggers = hasSelection ? [...new Set(selection!.triggersFired)] : [];
  const mcpToolsCount = selection?.mcpToolsCount ?? 0;
  const discoverableCount = selection?.discoverableCount ?? 0;

  return (
    <div className={classes.wrap}>
      <div className={classes.headerRow}>
        <span className={classes.title}>active tools</span>
        <span className={classes.count}>
          <span
            className={classes.countNum}
            data-empty={!hasSelection || undefined}
            data-full={isFull || undefined}
            data-near={isNearFull || undefined}
          >
            {hasSelection ? count : "—"}
          </span>
          <span className={classes.countSep}>/</span>
          <span className={classes.countCap}>{cap}</span>
          {hasSelection && discoverableCount > 0 && (
            <span className={classes.discoverableLabel}>
              +{discoverableCount} discoverable
            </span>
          )}
          {!hasSelection && (
            <span className={classes.emptyHint}>no chat yet</span>
          )}
        </span>
      </div>
      <div className={classes.barTrack}>
        <div
          className={classes.barFill}
          style={{ width: `${Math.min(pct, 100)}%` }}
          data-full={isFull || undefined}
          data-near={isNearFull || undefined}
        />
      </div>
      {(triggers.length > 0 || mcpToolsCount > 0) && (
        <div className={classes.triggers}>
          <span className={classes.triggersLabel}>triggers</span>
          {triggers.map((t) => (
            <span key={t} className={classes.triggerBadge}>{t}</span>
          ))}
          {mcpToolsCount > 0 && (
            <span className={`${classes.triggerBadge} ${classes.mcpBadge}`}>
              +{mcpToolsCount} mcp
            </span>
          )}
        </div>
      )}
    </div>
  );
}
