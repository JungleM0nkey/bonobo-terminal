import { Tooltip } from "@mantine/core";
import {
  IconChevronRight,
  IconLoader2,
  IconPlayerPlay,
  IconTrash,
} from "@tabler/icons-react";
import type { InstalledBuild } from "../useUpdateState";
import { formatBytes, formatDate } from "@bonobo/ui";
import classes from "../UpdatePanel.module.css";

/* ── Helpers ──────────────────────────────────────────────────── */

function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}

/* ── Props ────────────────────────────────────────────────────── */

interface BuildListProps {
  builds: InstalledBuild[];
  buildsOpen: boolean;
  switching: number | null;
  deleting: number | null;
  onToggle: () => void;
  onSwitch: (buildNumber: number) => void;
  onDelete: (buildNumber: number) => void;
}

/* ── Component ────────────────────────────────────────────────── */

export function BuildList({
  builds,
  buildsOpen,
  switching,
  deleting,
  onToggle,
  onSwitch,
  onDelete,
}: BuildListProps) {
  if (builds.length === 0) return null;

  return (
    <div className={classes.detailsSection}>
      <button
        className={classes.detailsHeader}
        onClick={onToggle}
        type="button"
      >
        <span>Builds ({builds.length})</span>
        <IconChevronRight
          size={11}
          className={classes.detailsChevron}
          data-open={buildsOpen || undefined}
        />
      </button>
      {buildsOpen && (
        <div className={classes.buildsBlock}>
          {builds.map((b) => (
            <div
              key={b.build}
              className={`${classes.buildRow} ${b.active ? classes.buildRowActive : ""}`}
            >
              <div className={classes.buildInfo}>
                <span className={classes.buildLabel}>
                  b{b.build}
                  <span className={classes.commitHash}>{shortCommit(b.commit)}</span>
                </span>
                {b.active && <span className={classes.activeBadge}>active</span>}
                {b.installedAt && (
                  <span className={classes.buildSize}>{formatDate(b.installedAt)}</span>
                )}
                {b.sizeBytes != null && (
                  <span className={classes.buildSize}>{formatBytes(b.sizeBytes)}</span>
                )}
              </div>
              <div className={classes.buildActions}>
                {!b.active && (
                  <Tooltip label={`Switch to b${b.build}`}>
                    <button
                      className={classes.buildActionBtn}
                      onClick={() => onSwitch(b.build)}
                      disabled={switching !== null || deleting !== null}
                      type="button"
                    >
                      {switching === b.build ? (
                        <IconLoader2 size={11} className={classes.spinIcon} />
                      ) : (
                        <IconPlayerPlay size={11} />
                      )}
                    </button>
                  </Tooltip>
                )}
                {!b.active && (
                  <Tooltip label={`Delete b${b.build}`}>
                    <button
                      className={classes.buildActionBtn}
                      onClick={() => onDelete(b.build)}
                      disabled={deleting !== null || switching !== null}
                      type="button"
                      data-danger
                    >
                      {deleting === b.build ? (
                        <IconLoader2 size={11} className={classes.spinIcon} />
                      ) : (
                        <IconTrash size={11} />
                      )}
                    </button>
                  </Tooltip>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
