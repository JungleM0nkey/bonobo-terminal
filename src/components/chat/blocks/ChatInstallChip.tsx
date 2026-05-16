/**
 * Compact inline progress chip for an `install_model_for_hardware` tool call.
 *
 * Subscribes to `useChatInstallRunsStore` (fed by the chat-stream
 * `install_progress` SSE event) and renders the freshest non-terminal run
 * for the OWNING conversation. Scoping by conversation prevents a run
 * triggered from conversation B from rendering under a historical pill in
 * conversation A.
 *
 * Clicking the chip jumps the right panel to Models > Installed where the
 * full `InstallProgressCard` is rendered by `useActiveInstallRuns`.
 *
 * v1 mapping is deliberately by-conversation rather than by-toolCallId:
 * installs within a single conversation are nearly always one-at-a-time, and
 * not threading toolCallId through every install_progress event keeps the
 * server-side change surface zero.
 */

import { useMemo } from "react";
import {
  IconCircleCheck,
  IconAlertTriangle,
  IconLoader2,
} from "@tabler/icons-react";
import { useChatInstallRunsStore, type ChatInstallRun } from "../../../stores/chatInstallRunsStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import styles from "./ChatInstallChip.module.css";

const PHASE_LABELS: Record<string, string> = {
  resolving: "Resolving",
  selecting: "Selecting quant",
  downloading: "Downloading",
  benching: "Benchmarking",
  tuning: "Tuning",
  activating: "Activating",
  done: "Installed",
  failed: "Failed",
  cancelled: "Cancelled",
  awaiting_clarification: "Awaiting choice",
};

function formatGb(b: number): string {
  return `${(b / 1024 ** 3).toFixed(1)} GB`;
}

/** Pick the most-recently-updated run that isn't done/failed/cancelled,
 *  scoped to a conversation. Runs without a `conversationId` (legacy
 *  in-flight when the field was added) are excluded once a `conversationId`
 *  filter is provided. Falls back to the freshest terminal run in scope
 *  so the chip can briefly show the final outcome before the store GCs it. */
function pickFreshestRun(
  runs: Map<string, ChatInstallRun>,
  conversationId: string,
): ChatInstallRun | null {
  let active: ChatInstallRun | null = null;
  let terminal: ChatInstallRun | null = null;
  for (const r of runs.values()) {
    if (r.conversationId !== conversationId) continue;
    const isTerminal = r.phase === "done" || r.phase === "failed" || r.phase === "cancelled";
    if (isTerminal) {
      if (!terminal || r.updatedAt > terminal.updatedAt) terminal = r;
    } else {
      if (!active || r.updatedAt > active.updatedAt) active = r;
    }
  }
  return active ?? terminal;
}

interface ChatInstallChipProps {
  conversationId: string;
}

export function ChatInstallChip({ conversationId }: ChatInstallChipProps) {
  const runs = useChatInstallRunsStore((s) => s.runs);
  const focusModelsInstalledTab = useUIStore((s) => s.focusModelsInstalledTab);
  const run = useMemo(
    () => pickFreshestRun(runs, conversationId),
    [runs, conversationId],
  );

  if (!run) return null;

  const isFailed = run.phase === "failed" || run.phase === "cancelled";
  const isDone = run.phase === "done";
  const isDownloading = run.phase === "downloading";
  const pct =
    isDownloading && run.bytesTotal && run.bytesDone != null
      ? Math.min(100, Math.round((run.bytesDone / run.bytesTotal) * 100))
      : null;

  const icon = isFailed ? (
    <IconAlertTriangle size={12} className={styles.icon} />
  ) : isDone ? (
    <IconCircleCheck size={12} className={styles.icon} />
  ) : (
    <IconLoader2 size={12} className={styles.icon} />
  );

  const label = PHASE_LABELS[run.phase] ?? run.phase;
  const stateClass = isFailed ? styles.failed : isDone ? styles.done : "";

  return (
    <button
      type="button"
      className={`${styles.chip} ${stateClass}`}
      onClick={focusModelsInstalledTab}
      aria-label={`${label} — open Models panel`}
      title="Open Models > Installed"
    >
      {icon}
      <span className={styles.label}>
        {label}
        {pct != null ? ` ${pct}%` : ""}
      </span>
      {isDownloading && pct != null && (
        <>
          <div className={styles.bar} aria-hidden="true">
            <div className={styles.barFill} style={{ width: `${pct}%` }} />
          </div>
          {run.bytesDone != null && run.bytesTotal != null && (
            <span className={styles.bytes}>
              {formatGb(run.bytesDone)} / {formatGb(run.bytesTotal)}
            </span>
          )}
        </>
      )}
      <span className={styles.arrow} aria-hidden="true">→</span>
    </button>
  );
}
