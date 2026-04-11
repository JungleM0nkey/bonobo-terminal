import { Button } from "@mantine/core";
import { IconLoader2, IconX } from "@tabler/icons-react";
import type { Phase } from "../useUpdateState";
import classes from "../UpdatePanel.module.css";

/* ── Constants ────────────────────────────────────────────────── */

const FRIENDLY_PHASE: Record<string, string> = {
  checking: "Preparing...",
  downloading: "Downloading...",
  extracting: "Extracting archive...",
  installing: "Installing and restarting server...",
  complete: "Update installed \u2014 server restarted",
  error: "Installation failed",
};

/* ── Props ────────────────────────────────────────────────────── */

interface InstallProgressProps {
  phase: Phase;
  downloadProgress: number;
  canCancel: boolean;
  onCancel: () => void;
}

/* ── Component ────────────────────────────────────────────────── */

export function InstallProgress({
  phase,
  downloadProgress,
  canCancel,
  onCancel,
}: InstallProgressProps) {
  return (
    <div className={classes.progressBlock}>
      <div className={classes.progressRow}>
        <IconLoader2 size={12} className={classes.spinIcon} />
        <span>
          {phase === "downloading"
            ? `${FRIENDLY_PHASE.downloading} ${downloadProgress}%`
            : FRIENDLY_PHASE[phase] ?? `${phase}...`}
        </span>
      </div>
      {phase === "downloading" && (
        <div className={classes.progressBar}>
          <div className={classes.progressFill} style={{ width: `${downloadProgress}%` }} />
        </div>
      )}
      {canCancel && (
        <Button
          className={classes.cancelBtn}
          size="compact-xs"
          variant="subtle"
          color="gray"
          leftSection={<IconX size={10} />}
          onClick={onCancel}
        >
          Cancel
        </Button>
      )}
    </div>
  );
}
