/**
 * LogList — empty-state + scroll-viewport wrapper around the row map.
 * Mounts `<OverflowPillAffordance>` so partially-clipped rows dissolve
 * into the chrome instead of hard-cutting at the scroll edges.
 */
import { useRef } from "react";
import { IconListDetails } from "@tabler/icons-react";
import { OverflowPillAffordance } from "../../shared/OverflowPillAffordance.js";
import { LogRow } from "./LogRow.js";
import type { CaptureState, LogEntry } from "./logFormat.js";
import classes from "./LogList.module.css";

interface LogListProps {
  entries: LogEntry[];
  captureState: CaptureState;
  connecting: boolean;
  streamError: string | null;
  /** True when entries are present but the active filter zeroes them out. */
  filteredOut: boolean;
}

export function LogList({
  entries,
  captureState,
  connecting,
  streamError,
  filteredOut,
}: LogListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const showEmpty = entries.length === 0;

  const emptyMessage = filteredOut
    ? "No entries match the current filters."
    : captureState === "idle"
      ? "Press Start to tail logs."
      : captureState === "paused"
        ? "Stream paused — resume to tail logs."
        : connecting
          ? "Connecting…"
          : "No entries yet.";

  return (
    <>
      {streamError && <div className={classes.streamError}>{streamError}</div>}
      <div
        ref={listRef}
        className={classes.list}
        role="log"
        aria-live="polite"
      >
        {showEmpty ? (
          <div className={classes.empty}>
            <IconListDetails
              size={96}
              stroke={1.25}
              className={classes.emptyIcon}
              aria-hidden="true"
            />
            <span className={classes.emptyLabel}>{emptyMessage}</span>
          </div>
        ) : (
          entries.map((e) => <LogRow key={e.id} entry={e} />)
        )}
        <OverflowPillAffordance containerRef={listRef} pills={false} />
      </div>
    </>
  );
}
