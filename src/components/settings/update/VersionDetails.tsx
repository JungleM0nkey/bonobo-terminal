import { IconChevronRight } from "@tabler/icons-react";
import type { VersionInfo, UpdateInfo } from "../useUpdateState";
import classes from "../UpdatePanel.module.css";

/* ── Helpers ──────────────────────────────────────────────────── */

function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}

/* ── Props ────────────────────────────────────────────────────── */

interface VersionDetailsProps {
  current: VersionInfo | null;
  previous: VersionInfo | null;
  latest: { build: number; commit: string; tag: string; publishedAt: string } | null;
  info: UpdateInfo | null;
  repoUrl: string | null;
  detailsOpen: boolean;
  onToggle: () => void;
}

/* ── Component ────────────────────────────────────────────────── */

export function VersionDetails({
  current,
  previous,
  latest,
  info,
  repoUrl,
  detailsOpen,
  onToggle,
}: VersionDetailsProps) {
  if (!current && !latest) return null;

  return (
    <div className={classes.detailsSection}>
      <button
        className={classes.detailsHeader}
        onClick={onToggle}
        type="button"
      >
        <span>Details</span>
        <IconChevronRight
          size={11}
          className={classes.detailsChevron}
          data-open={detailsOpen || undefined}
        />
      </button>
      {detailsOpen && (
        <div className={classes.detailsBlock}>
          {current?.tag && (
            <div className={classes.detailRow}>
              <span className={classes.detailKey}>tag</span>
              <span className={classes.detailVal}>{current.tag}</span>
            </div>
          )}
          {current?.asset && (
            <div className={classes.detailRow}>
              <span className={classes.detailKey}>asset</span>
              <span className={classes.detailVal}>{current.asset}</span>
            </div>
          )}
          {current?.commit && (
            <div className={classes.detailRow}>
              <span className={classes.detailKey}>commit</span>
              <span className={classes.detailVal}>{current.commit}</span>
            </div>
          )}
          {latest?.tag && repoUrl && (
            <div className={classes.detailRow}>
              <span className={classes.detailKey}>latest tag</span>
              <a
                href={`${repoUrl}/releases/tag/${encodeURIComponent(latest.tag)}`}
                target="_blank"
                rel="noopener noreferrer"
                className={classes.detailLink}
              >
                {latest.tag}
              </a>
            </div>
          )}
          {previous && (
            <div className={classes.detailRow}>
              <span className={classes.detailKey}>previous</span>
              <span className={classes.detailVal}>b{previous.build} ({shortCommit(previous.commit)})</span>
            </div>
          )}
          {info && repoUrl && (
            <div className={classes.detailRow}>
              <span className={classes.detailKey}>repo</span>
              <a href={repoUrl} target="_blank" rel="noopener noreferrer" className={classes.detailLink}>
                {info.repo}
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
