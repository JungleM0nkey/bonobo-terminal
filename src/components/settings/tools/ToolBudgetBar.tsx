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

  if (!selection) return null;

  const pct = selection.toolCap > 0
    ? Math.round((selection.toolCount / selection.toolCap) * 100)
    : 0;
  const isFull = selection.toolCount >= selection.toolCap;
  const isNearFull = pct >= 80 && !isFull;

  // Deduplicate triggers
  const triggers = [...new Set(selection.triggersFired)];

  return (
    <div className={classes.wrap}>
      <div className={classes.headerRow}>
        <span className={classes.title}>active tools</span>
        <span className={classes.count}>
          <span className={classes.countNum} data-full={isFull || undefined} data-near={isNearFull || undefined}>
            {selection.toolCount}
          </span>
          <span className={classes.countSep}>/</span>
          <span className={classes.countCap}>{selection.toolCap}</span>
          {selection.discoverableCount > 0 && (
            <span className={classes.discoverableLabel}>
              +{selection.discoverableCount} discoverable
            </span>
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
      {(triggers.length > 0 || selection.mcpToolsCount > 0) && (
        <div className={classes.triggers}>
          <span className={classes.triggersLabel}>triggers</span>
          {triggers.map((t) => (
            <span key={t} className={classes.triggerBadge}>{t}</span>
          ))}
          {selection.mcpToolsCount > 0 && (
            <span className={`${classes.triggerBadge} ${classes.mcpBadge}`}>
              +{selection.mcpToolsCount} mcp
            </span>
          )}
        </div>
      )}
    </div>
  );
}
