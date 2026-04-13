import { useState } from "react";
import type { CrashRecord } from "../../types/modelPreset";
import classes from "./ModelPanel.module.css";

export interface CrashHistoryPanelProps {
  crashHistory: CrashRecord[];
  llamaError: string | null;
}

export function CrashHistoryPanel({ crashHistory, llamaError }: CrashHistoryPanelProps) {
  const [crashExpanded, setCrashExpanded] = useState(false);

  return (
    <>
      {llamaError && (
        <div className={classes.errorText}>{llamaError}</div>
      )}
      {crashHistory.length > 0 && (() => {
        const latest = crashHistory[crashHistory.length - 1];
        const uptimeSec = Math.round(latest.uptimeMs / 1000);
        const uptimeLabel = uptimeSec < 60
          ? `${uptimeSec}s`
          : `${Math.floor(uptimeSec / 60)}m ${uptimeSec % 60}s`;
        return (
          <div className={classes.crashDetail}>
            <div className={classes.crashSummary}>
              <span className={classes.crashSignal}>{latest.signal}</span>
              <span className={classes.crashMeta}>
                uptime {uptimeLabel}
                {latest.presetId && ` \u00b7 ${latest.presetId}`}
                {latest.autoRestarted && " \u00b7 auto-restarted"}
              </span>
              {crashHistory.length > 1 && (
                <button
                  type="button"
                  className={classes.crashToggle}
                  onClick={() => setCrashExpanded((v) => !v)}
                >
                  {crashExpanded ? "hide" : `+${crashHistory.length - 1} more`}
                </button>
              )}
            </div>
            {crashExpanded && (
              <div className={classes.crashList}>
                {[...crashHistory].reverse().slice(1).map((cr) => {
                  const s = Math.round(cr.uptimeMs / 1000);
                  const ul = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
                  return (
                    <div key={cr.timestamp} className={classes.crashListItem}>
                      <span>{new Date(cr.timestamp).toLocaleTimeString()}</span>
                      <span>{cr.signal}</span>
                      <span>up {ul}</span>
                      {cr.presetId && <span>{cr.presetId}</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}
    </>
  );
}
