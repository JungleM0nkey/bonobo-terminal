import { useState } from "react";
import { Alert } from "@bonobo/ui";
import { IconChevronDown } from "@tabler/icons-react";
import type { CrashRecord } from "./modelPanelTypes";
import classes from "./LlamaErrorAlert.module.css";

interface Props {
  llamaError: string | null;
  crashHistory: CrashRecord[];
}

function formatUptime(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/**
 * Bonobo-native presentation of llama-server errors. Replaces the
 * mono-font red text + library CrashHistoryPanel with a single <Alert>
 * that surfaces the most recent crash inline and reveals older crashes
 * on demand.
 */
export function LlamaErrorAlert({ llamaError, crashHistory }: Props) {
  const [expanded, setExpanded] = useState(false);
  const latest = crashHistory.length > 0 ? crashHistory[crashHistory.length - 1] : null;
  const olderCount = Math.max(0, crashHistory.length - 1);

  if (!llamaError && !latest) return null;

  const title = llamaError ?? "llama-server crashed";

  return (
    <Alert
      color="red"
      variant="light"
      title={title}
      className={classes.alert}
    >
      {latest && (
        <div className={classes.body}>
          <div className={classes.summary}>
            <span className={classes.signal}>{latest.signal}</span>
            <span className={classes.meta}>
              uptime {formatUptime(latest.uptimeMs)}
              {latest.presetId ? ` · ${latest.presetId}` : ""}
              {latest.autoRestarted ? " · auto-restarted" : ""}
            </span>
            {olderCount > 0 && (
              <button
                type="button"
                className={classes.toggle}
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
              >
                <IconChevronDown
                  size={11}
                  className={classes.toggleChevron}
                  data-open={expanded || undefined}
                />
                {expanded ? "hide history" : `+${olderCount} earlier`}
              </button>
            )}
          </div>
          {expanded && olderCount > 0 && (
            <ul className={classes.list}>
              {[...crashHistory].reverse().slice(1).map((c) => (
                <li key={c.timestamp} className={classes.listItem}>
                  <span>{new Date(c.timestamp).toLocaleTimeString()}</span>
                  <span className={classes.signal}>{c.signal}</span>
                  <span>up {formatUptime(c.uptimeMs)}</span>
                  {c.presetId && <span className={classes.meta}>{c.presetId}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Alert>
  );
}
