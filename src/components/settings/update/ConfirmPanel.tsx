import { Button } from "@mantine/core";
import { IconDownload } from "@tabler/icons-react";
import type { UpdateCheckResult, UpdateInfo } from "../useUpdateState";
import { formatBytes } from "@bonobo/ui";
import classes from "../UpdatePanel.module.css";

/* ── Helpers ──────────────────────────────────────────────────── */

function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}

function variantLabel(v: { backend: string; cudaVersion?: string; cudart: boolean; avx: string }): string {
  const parts: string[] = [v.backend];
  if (v.cudaVersion) parts[0] += ` ${v.cudaVersion}`;
  if (v.cudart) parts.push("cudart");
  parts.push(v.avx);
  return parts.join(" \u00b7 ");
}

/* ── Props ────────────────────────────────────────────────────── */

interface ConfirmPanelProps {
  checkResult: UpdateCheckResult;
  info: UpdateInfo | null;
  onCancel: () => void;
  onInstall: () => void;
}

/* ── Component ────────────────────────────────────────────────── */

export function ConfirmPanel({
  checkResult,
  info,
  onCancel,
  onInstall,
}: ConfirmPanelProps) {
  const latest = checkResult.latest;
  if (!latest) return null;

  return (
    <div className={classes.confirmPanel}>
      <div className={classes.confirmTitle}>
        Install b{latest.build} ({shortCommit(latest.commit)})?
      </div>
      {checkResult.asset && (
        <div className={classes.confirmDetails}>
          <div className={classes.confirmRow}>
            <span className={classes.confirmKey}>asset</span>
            <span className={classes.confirmVal}>{checkResult.asset.name}</span>
          </div>
          <div className={classes.confirmRow}>
            <span className={classes.confirmKey}>size</span>
            <span className={classes.confirmVal}>{formatBytes(checkResult.asset.size)}</span>
          </div>
          {info?.variant && (
            <div className={classes.confirmRow}>
              <span className={classes.confirmKey}>variant</span>
              <span className={classes.confirmVal}>{variantLabel(info.variant)}</span>
            </div>
          )}
        </div>
      )}
      <div className={classes.confirmWarning}>Server will restart during installation.</div>
      <div className={classes.controls}>
        <Button
          className={classes.controlBtn}
          size="compact-xs"
          variant="light"
          color="gray"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          className={classes.controlBtn}
          size="compact-xs"
          variant="light"
          color="teal"
          leftSection={<IconDownload size={12} />}
          onClick={onInstall}
        >
          Install now
        </Button>
      </div>
    </div>
  );
}
