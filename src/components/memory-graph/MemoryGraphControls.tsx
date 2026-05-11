import { IconRefresh } from "@tabler/icons-react";
import classes from "./MemoryGraphView.module.css";
import type { ResetMode } from "../../stores/memoryGraphStore.js";

interface MemoryGraphControlsProps {
  centeredLabel: string | null;
  onReset: () => void;
  nextResetMode: ResetMode;
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1) + "…";
}

export function MemoryGraphControls({
  centeredLabel,
  onReset,
  nextResetMode,
}: MemoryGraphControlsProps) {
  const status = centeredLabel ? `Centered on: ${truncate(centeredLabel, 40)}` : "Free view";
  const tooltip = nextResetMode === "seed" ? "Reset to original prompt" : "Fit all nodes";
  return (
    <div className={classes.controlBar}>
      <span className={classes.controlStatus}>{status}</span>
      <span className={classes.controlSep}>·</span>
      <button
        type="button"
        className={classes.controlBtn}
        onClick={onReset}
        title={tooltip}
        aria-label={tooltip}
      >
        <IconRefresh size={11} stroke={1.5} />
        Reset
      </button>
    </div>
  );
}
