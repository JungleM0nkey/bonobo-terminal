import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../../services/api";
import { useUIStore } from "../../stores/uiStore.js";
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
      const res = await apiFetch("/api/system/knowledge-map");
      if (res.ok) {
        const data: KnowledgeMapResponse = await res.json();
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

  if (!selection) {
    return (
      <div className={classes.wrap}>
        <div className={classes.barRow}>
          <div className={classes.barTrack}>
            <div className={classes.barFill} style={{ width: "0%" }} />
          </div>
          <span className={classes.barLabel}>no data yet</span>
        </div>
      </div>
    );
  }

  const pct = selection.toolCap > 0
    ? Math.round((selection.toolCount / selection.toolCap) * 100)
    : 0;
  const isFull = selection.toolCount >= selection.toolCap;

  // Deduplicate triggers
  const triggers = [...new Set(selection.triggersFired)];

  return (
    <div className={classes.wrap}>
      <div className={classes.barRow}>
        <div className={classes.barTrack}>
          <div
            className={classes.barFill}
            style={{ width: `${Math.min(pct, 100)}%` }}
            data-full={isFull || undefined}
          />
        </div>
        <span className={classes.barLabel}>
          {selection.toolCount} / {selection.toolCap} tools
          {selection.discoverableCount > 0 && (
            <span className={classes.discoverableLabel}>
              {" "}(+{selection.discoverableCount} discoverable)
            </span>
          )}
        </span>
      </div>
      {(triggers.length > 0 || selection.mcpToolsCount > 0) && (
        <div className={classes.triggers}>
          {triggers.map((t) => (
            <span key={t} className={classes.triggerBadge}>{t}</span>
          ))}
          {selection.mcpToolsCount > 0 && (
            <span className={classes.triggerBadge}>
              +{selection.mcpToolsCount} mcp
            </span>
          )}
        </div>
      )}
    </div>
  );
}
