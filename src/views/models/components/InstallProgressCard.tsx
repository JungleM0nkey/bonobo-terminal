/**
 * Phase-by-phase progress card for an active install run.
 * Mounts in the Models panel above the Installed list whenever an active run
 * is in flight. SSE-driven via useInstallRun.
 */

import { useMemo } from "react";
import { useInstallRun } from "../../../hooks/modelPortal/useInstallRun.js";
import { cancelInstallRun } from "../../../services/installRunsApi.js";
import styles from "./InstallProgressCard.module.css";

const PHASES = [
  { key: "resolving", label: "Resolving" },
  { key: "selecting", label: "Selecting quant" },
  { key: "downloading", label: "Downloading" },
  { key: "benching", label: "Benchmarking" },
  { key: "tuning", label: "Tuning" },
  { key: "activating", label: "Activating" },
] as const;

const TERMINAL = new Set(["done", "failed", "cancelled", "awaiting_clarification"]);

interface Props {
  runId: string;
}

function formatGb(b: number): string {
  return `${(b / 1024 ** 3).toFixed(1)} GB`;
}

export function InstallProgressCard({ runId }: Props) {
  const { run, bytesDone, bytesTotal } = useInstallRun(runId);

  const currentIndex = useMemo(() => {
    if (!run) return -1;
    return PHASES.findIndex((p) => p.key === run.status);
  }, [run]);

  if (!run) return null;

  const isTerminal = TERMINAL.has(run.status);
  const isFailure = run.status === "failed";
  const isAmbig = run.status === "awaiting_clarification";

  const onCancel = () => {
    cancelInstallRun(runId).catch(() => {
      /* swallow */
    });
  };

  return (
    <div className={`${styles.card} ${isFailure ? styles.failed : ""}`}>
      <div className={styles.header}>
        <strong>{`Installing ${run.candidateRepo ?? run.query}`}</strong>
        {!isTerminal && (
          <button onClick={onCancel} type="button" className={styles.cancelBtn}>
            Cancel
          </button>
        )}
      </div>

      <ul className={styles.phaseList}>
        {PHASES.map((p, i) => {
          const done = i < currentIndex;
          const active = i === currentIndex && !isTerminal;
          const icon = done ? "✓" : active ? "●" : "○";
          let label: string = p.label;
          if (p.key === "selecting" && run.chosenFile) {
            const tag =
              run.chosenFile.match(/[.\-_](IQ?\d_?\w*|Q\d_?\w*)\.gguf$/i)?.[1] ?? "";
            label = `${p.label}: ${tag}`;
          }
          if (p.key === "downloading" && active && bytesTotal && bytesDone != null) {
            const pct = Math.round((bytesDone / bytesTotal) * 100);
            label = `${p.label}: ${pct}% (${formatGb(bytesDone)} / ${formatGb(bytesTotal)})`;
          }
          const className = active ? styles.active : done ? styles.done : styles.pending;
          return (
            <li key={p.key} className={className}>
              {icon} {label}
            </li>
          );
        })}
      </ul>

      {isAmbig && run.candidates && (
        <div className={styles.candidates}>
          <p>Multiple matches — pick one:</p>
          <ul>
            {run.candidates.map((c) => (
              <li key={c.repoId}>
                <strong>{c.repoId}</strong> ({c.trustTier}, {c.variant},{" "}
                {c.paramsB ?? "?"}B)
              </li>
            ))}
          </ul>
        </div>
      )}

      {isFailure && (
        <div className={styles.failure}>
          <p>
            Failed during {run.failedPhase}: {run.errorMessage}
          </p>
        </div>
      )}

      {run.status === "done" && (
        <div className={styles.success}>
          Active: {run.candidateRepo} ({run.speedTps?.toFixed(1) ?? "?"} t/s)
        </div>
      )}
    </div>
  );
}
