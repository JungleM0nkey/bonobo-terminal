/**
 * RunnerLogView — SSE log viewer for a running project runner.
 * Subscribes to /api/projects/:projectId/runners/:rid/logs and renders
 * stdout/stderr lines with inline ANSI SGR stripping (anser dep deferred).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { IconAlertCircle, IconX } from "@tabler/icons-react";
import { getAuthToken } from "../../services/api";
import { useRunnersStore, type RunnerStatus } from "../../stores/runnersStore";
import styles from "./RunnerLogView.module.css";

interface LogEntry {
  ts: number;
  stream: "stdout" | "stderr";
  line: string;
}

interface Suggestion {
  kind: "install-dep";
  framework: string;
  command: string;
  hint: string;
  ts: number;
}

const ANSI_SGR = /\x1b\[[0-9;]*m/g;
function stripAnsi(s: string): string {
  return s.replace(ANSI_SGR, "");
}

const RUNNER_STATUSES: readonly RunnerStatus[] = ["starting", "running", "exited", "crashed"];
function isRunnerStatus(v: string): v is RunnerStatus {
  return (RUNNER_STATUSES as readonly string[]).includes(v);
}

export interface RunnerLogViewProps {
  projectId: string;
  rid: string;
}

export function RunnerLogView({ projectId, rid }: RunnerLogViewProps) {
  const [lines, setLines] = useState<LogEntry[]>([]);
  const [drops, setDrops] = useState(0);
  // Suggestions are keyed by `command` so duplicate emissions (server-side
  // debounce escaped or replay-on-resubscribe) don't render twice.
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const boxRef = useRef<HTMLDivElement>(null);

  const handleCopyCommand = useCallback((cmd: string) => {
    void navigator.clipboard?.writeText(cmd).catch(() => { /* ignore */ });
  }, []);

  const handleDismiss = useCallback((cmd: string) => {
    setDismissed((prev) => {
      const next = new Set(prev);
      next.add(cmd);
      return next;
    });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    (async () => {
      const res = await fetch(`/api/projects/${projectId}/runners/${rid}/logs`, {
        headers: { Authorization: `Bearer ${getAuthToken()}` },
        signal: ctrl.signal,
      });
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const [ev, dataLine] = parseFrame(frame);
          if (!dataLine) continue;
          try {
            if (ev === "log") {
              const entry = JSON.parse(dataLine) as LogEntry;
              setLines((ls) => {
                const next = [...ls, entry];
                return next.length > 9999 ? next.slice(-9999) : next;
              });
            } else if (ev === "drop") {
              setDrops((d) => d + (JSON.parse(dataLine).count ?? 0));
            } else if (ev === "suggestion") {
              const s = JSON.parse(dataLine) as Suggestion;
              setSuggestions((cur) => {
                if (cur.some((x) => x.command === s.command)) return cur;
                return [...cur, s];
              });
            } else if (ev === "status") {
              const { status, exitCode, errorReason } = JSON.parse(dataLine) as {
                status: string;
                exitCode?: number;
                errorReason?: string;
              };
              if (isRunnerStatus(status)) {
                useRunnersStore.getState().setStatus(projectId, rid, status, { exitCode, errorReason });
              }
            }
          } catch {
            /* malformed frame — skip */
          }
        }
      }
    })().catch(() => {
      /* aborted or network drop */
    });
    return () => ctrl.abort();
  }, [projectId, rid]);

  // Autoscroll to bottom when lines change
  useEffect(() => {
    const el = boxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const visibleSuggestions = suggestions.filter((s) => !dismissed.has(s.command));

  return (
    <div className={styles.wrapper}>
      {visibleSuggestions.map((s) => (
        <div key={s.command} className={styles.suggestion} role="status">
          <IconAlertCircle size={16} className={styles.suggestionIcon} aria-hidden />
          <span className={styles.suggestionText}>
            Missing dependency. Run <code className={styles.suggestionCmd}>{s.command}</code>?
          </span>
          <button
            type="button"
            className={styles.suggestionAction}
            onClick={() => handleCopyCommand(s.command)}
          >
            Copy command
          </button>
          <button
            type="button"
            className={styles.suggestionDismiss}
            onClick={() => handleDismiss(s.command)}
            aria-label="Dismiss suggestion"
          >
            <IconX size={14} aria-hidden />
          </button>
        </div>
      ))}
      <div className={styles.root} ref={boxRef}>
        {lines.length === 0 && <div className={styles.empty}>Waiting for output…</div>}
        {lines.map((e, i) => (
          <div key={i} className={e.stream === "stderr" ? styles.stderr : styles.stdout}>
            {stripAnsi(e.line)}
          </div>
        ))}
        {drops > 0 && (
          <div className={styles.drop}>… {drops} log frames dropped (slow consumer)</div>
        )}
      </div>
    </div>
  );
}

function parseFrame(frame: string): [string | null, string | null] {
  let ev: string | null = null;
  let data: string | null = null;
  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) ev = line.slice(6).trim();
    else if (line.startsWith("data:")) data = line.slice(5).trim();
  }
  return [ev, data];
}
