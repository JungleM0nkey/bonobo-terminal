/**
 * LogRow — one entry in the live tail.
 *
 * Owns its own expand toggle + copy-flash state so each row is cheap to
 * re-render when a new entry arrives at the top of the list (React.memo
 * compares the `entry` reference, which is stable across pushes). Hover
 * reveals two copy buttons: plain line and JSON. Click anywhere else on
 * the row toggles an inline detail body.
 */
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { IconBraces, IconCheck, IconCopy } from "@tabler/icons-react";
import {
  LEVEL_ABBR,
  LEVEL_ICON,
  formatCopyJson,
  formatCopyLine,
  formatTime,
  type LogEntry,
} from "./logFormat.js";
import classes from "./LogRow.module.css";

interface LogRowProps {
  entry: LogEntry;
}

type CopyKind = "line" | "json";

function LogRowImpl({ entry }: LogRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [flash, setFlash] = useState<CopyKind | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const LevelIcon = LEVEL_ICON[entry.level];

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(
    (kind: CopyKind) => {
      const text = kind === "line" ? formatCopyLine(entry) : formatCopyJson(entry);
      void navigator.clipboard
        ?.writeText(text)
        .then(() => {
          setFlash(kind);
          if (flashTimerRef.current !== null) {
            window.clearTimeout(flashTimerRef.current);
          }
          flashTimerRef.current = window.setTimeout(() => {
            setFlash(null);
            flashTimerRef.current = null;
          }, 1200);
        })
        .catch(() => {
          /* clipboard blocked — silently no-op; user can re-select */
        });
    },
    [entry],
  );

  return (
    <div
      role="button"
      tabIndex={0}
      className={classes.row}
      data-level={entry.level}
      data-expanded={expanded || undefined}
      aria-expanded={expanded}
      onClick={() => setExpanded((v) => !v)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setExpanded((v) => !v);
        }
      }}
    >
      <span className={classes.ts}>{formatTime(entry.ts)}</span>
      <span className={classes.level}>
        <LevelIcon size={10} stroke={2} className={classes.levelIcon} />
        {LEVEL_ABBR[entry.level]}
      </span>
      <span className={classes.tag}>{entry.tag}</span>
      {entry.convId ? (
        <span className={classes.convId}>{entry.convId.slice(0, 8)}</span>
      ) : (
        <span className={classes.convId} aria-hidden="true">—</span>
      )}
      <span className={classes.msg}>{entry.msg}</span>

      <span
        className={classes.actions}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className={classes.actionBtn}
          data-flash={flash === "line" || undefined}
          onClick={() => handleCopy("line")}
          title="Copy line"
          aria-label="Copy log line as text"
        >
          {flash === "line" ? <IconCheck size={11} stroke={2.5} /> : <IconCopy size={11} />}
        </button>
        <button
          type="button"
          className={classes.actionBtn}
          data-flash={flash === "json" || undefined}
          onClick={() => handleCopy("json")}
          title="Copy as JSON"
          aria-label="Copy log entry as JSON"
        >
          {flash === "json" ? <IconCheck size={11} stroke={2.5} /> : <IconBraces size={11} />}
        </button>
      </span>

      {expanded && (
        <div className={classes.body}>
          <dl className={classes.bodyGrid}>
            <dt>Time</dt>
            <dd>{new Date(entry.ts).toISOString()}</dd>
            <dt>Level</dt>
            <dd>{entry.level}</dd>
            <dt>Tag</dt>
            <dd>{entry.tag}</dd>
            {entry.convId && (
              <>
                <dt>Conv</dt>
                <dd>{entry.convId}</dd>
              </>
            )}
            <dt>Id</dt>
            <dd>{entry.id}</dd>
            <dt>Message</dt>
            <dd className={classes.bodyMsg}>{entry.msg}</dd>
          </dl>
        </div>
      )}
    </div>
  );
}

export const LogRow = memo(LogRowImpl);
