import { Tooltip } from "@mantine/core";
import type { VersionInfo, VersionMetadata, UpdateInfo } from "../useUpdateState";
import { formatDate, basename } from "@bonobo/ui";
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

function isStaleCheck(lastCheckAt: string | null): boolean {
  if (!lastCheckAt) return false;
  return Date.now() - new Date(lastCheckAt).getTime() > 24 * 60 * 60 * 1000;
}

/* ── Props ────────────────────────────────────────────────────── */

interface VersionTableProps {
  current: VersionInfo | null;
  latest: { build: number; commit: string; tag: string; publishedAt: string } | null;
  info: UpdateInfo | null;
  meta: VersionMetadata | null;
  updateAvailable: boolean;
  repoUrl: string | null;
}

/* ── Component ────────────────────────────────────────────────── */

export function VersionTable({
  current,
  latest,
  info,
  meta,
  updateAvailable,
  repoUrl,
}: VersionTableProps) {
  return (
    <div className={classes.versionTable}>
      {/* Installed */}
      <div className={classes.versionRow}>
        <span className={classes.versionLabel}>installed</span>
        {current ? (
          <span className={classes.versionValue}>
            b{current.build}
            <span className={classes.commitHash}>{shortCommit(current.commit)}</span>
            {current.installedAt && (
              <span className={classes.dateHint}>{formatDate(current.installedAt)}</span>
            )}
          </span>
        ) : info?.sourceBuild ? (
          <Tooltip label={info.sourceBuild.tag}>
            <span className={classes.versionValue}>
              source
              <span className={classes.commitHash}>{shortCommit(info.sourceBuild.commit)}</span>
              {info.sourceBuild.date && (
                <span className={classes.dateHint}>{formatDate(info.sourceBuild.date)}</span>
              )}
            </span>
          </Tooltip>
        ) : (
          <span className={classes.versionMeta}>
            {info?.managed === false ? "source build" : "none"}
          </span>
        )}
      </div>

      {/* Latest */}
      <div className={classes.versionRow}>
        <span className={classes.versionLabel}>latest</span>
        {latest ? (
          <a
            href={repoUrl ? `${repoUrl}/releases/tag/${encodeURIComponent(latest.tag)}` : "#"}
            target="_blank"
            rel="noopener noreferrer"
            className={updateAvailable ? classes.versionLink : classes.versionLinkDim}
          >
            b{latest.build}
            <span className={classes.commitHash}>{shortCommit(latest.commit)}</span>
            {latest.publishedAt && (
              <span className={classes.dateHint}>{formatDate(latest.publishedAt)}</span>
            )}
          </a>
        ) : (
          <span className={classes.versionMeta}>checking...</span>
        )}
      </div>

      {/* Binary */}
      {info?.binaryPath && (
        <div className={classes.versionRow}>
          <span className={classes.versionLabel}>binary</span>
          <Tooltip label={info.binaryPath}>
            <span className={classes.versionMeta}>{basename(info.binaryPath)}</span>
          </Tooltip>
        </div>
      )}

      {/* Variant */}
      {info?.variant && (
        <div className={classes.versionRow}>
          <span className={classes.versionLabel}>variant</span>
          <span className={classes.versionMeta}>{variantLabel(info.variant)}</span>
        </div>
      )}

      {/* Last check + stale indicator */}
      {meta?.lastCheckAt && (
        <div className={classes.versionRow}>
          <span className={classes.versionLabel}>last check</span>
          <span className={classes.versionMeta}>
            {formatDate(meta.lastCheckAt)}
            {isStaleCheck(meta.lastCheckAt) && <span className={classes.staleBadge}>stale</span>}
          </span>
        </div>
      )}
    </div>
  );
}
