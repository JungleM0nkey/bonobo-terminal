import { useState, useEffect, useCallback, useRef } from "react";
import { Button, Loader, Tooltip } from "@mantine/core";
import {
  IconChevronRight,
  IconDownload,
  IconRefresh,
  IconArrowBack,
  IconCheck,
  IconLoader2,
  IconX,
  IconTrash,
  IconPlayerPlay,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { formatBytes, formatDate, basename } from "../../utils/formatters";
import classes from "./UpdatePanel.module.css";

/* ── Types ────────────────────────────────────────────────────── */

interface VersionInfo {
  build: number;
  commit: string;
  tag: string;
  installedAt: string;
  asset: string;
}

interface VersionMetadata {
  current: VersionInfo | null;
  previous: VersionInfo | null;
  lastCheckAt: string | null;
}

interface BinaryVariant {
  backend: "cuda" | "vulkan" | "cpu";
  cudaVersion?: string;
  cudart: boolean;
  avx: string;
}

interface SourceBuildInfo {
  commit: string;
  tag: string;
  date: string | null;
  path: string;
}

interface UpdateInfo {
  repo: string;
  variant: BinaryVariant;
  binaryPath: string;
  managed: boolean;
  sourceBuild: SourceBuildInfo | null;
}

interface UpdateCheckResult {
  available: boolean;
  current: VersionInfo | null;
  latest: { build: number; commit: string; tag: string; publishedAt: string } | null;
  asset: { name: string; url: string; size: number } | null;
}

interface InstalledBuild {
  build: number;
  commit: string;
  dir: string;
  active: boolean;
  installedAt: string | null;
  asset: string | null;
  sizeBytes: number | null;
}

type Phase =
  | "loading"   // mount: fetching /info + /check
  | "idle"
  | "confirm"   // install confirmation panel
  | "checking"
  | "downloading"
  | "extracting"
  | "installing"
  | "complete"
  | "error";

/* ── Helpers ──────────────────────────────────────────────────── */

function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}

function variantLabel(v: BinaryVariant): string {
  const parts: string[] = [v.backend];
  if (v.cudaVersion) parts[0] += ` ${v.cudaVersion}`;
  if (v.cudart) parts.push("cudart");
  parts.push(v.avx);
  return parts.join(" \u00b7 ");
}

const FRIENDLY_PHASE: Record<string, string> = {
  checking: "Preparing...",
  downloading: "Downloading...",
  extracting: "Extracting archive...",
  installing: "Installing and restarting server...",
  complete: "Update installed \u2014 server restarted",
  error: "Installation failed",
};

function isStaleCheck(lastCheckAt: string | null): boolean {
  if (!lastCheckAt) return false;
  return Date.now() - new Date(lastCheckAt).getTime() > 24 * 60 * 60 * 1000;
}

/* ── Component ────────────────────────────────────────────────── */

export function UpdatePanel() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [meta, setMeta] = useState<VersionMetadata | null>(null);
  const [checkResult, setCheckResult] = useState<UpdateCheckResult | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [installError, setInstallError] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const cancelledRef = useRef(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [builds, setBuilds] = useState<InstalledBuild[]>([]);
  const [buildsOpen, setBuildsOpen] = useState(false);
  const [switching, setSwitching] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);

  /* ── Data fetching ──────────────────────────────────────────── */

  const fetchMeta = useCallback(async () => {
    try {
      const res = await apiFetch("/api/llama/updates/status");
      if (res.ok) setMeta(await res.json());
    } catch { /* unreachable */ }
  }, []);

  const fetchBuilds = useCallback(async () => {
    try {
      const res = await apiFetch("/api/llama/updates/builds");
      if (res.ok) {
        const data = await res.json();
        setBuilds(data.builds ?? []);
      }
    } catch { /* ignore */ }
  }, []);

  // Mount: fetch /info + /check in parallel, then transition to idle
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [infoRes, checkRes] = await Promise.all([
        apiFetch("/api/llama/updates/info").catch(() => null),
        apiFetch("/api/llama/updates/check").catch(() => null),
      ]);

      if (cancelled) return;

      if (infoRes?.ok) setInfo(await infoRes.json());
      if (checkRes?.ok) {
        const result: UpdateCheckResult = await checkRes.json();
        setCheckResult(result);
      }

      // Also fetch metadata and builds
      await Promise.all([fetchMeta(), fetchBuilds()]);
      if (!cancelled) setPhase("idle");
    })();
    return () => { cancelled = true; };
  }, [fetchMeta, fetchBuilds]);

  /* ── Check for updates ──────────────────────────────────────── */

  const handleCheck = useCallback(async () => {
    setPhase("idle");
    setCheckResult(null);
    setInstallError(null);
    setFeedbackMsg(null);

    const res = await apiFetch("/api/llama/updates/check").catch(() => null);
    if (res?.ok) {
      setCheckResult(await res.json());
      await fetchMeta();
    } else {
      setInstallError("Failed to reach update server");
    }
  }, [fetchMeta]);

  /* ── Install flow (poll-based, no SSE) ────────────────────── */

  const handleInstall = useCallback(async () => {
    setPhase("checking");
    setInstallError(null);
    setFeedbackMsg(null);
    setDownloadProgress(0);
    cancelledRef.current = false;

    try {
      const res = await apiFetch("/api/llama/updates/install", { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: "Install request failed" }));
        throw new Error(body.error ?? "Install request failed");
      }
    } catch (err) {
      setPhase("error");
      setInstallError(err instanceof Error ? err.message : "Install failed");
      return;
    }

    const pollInterval = 2000;
    const maxPolls = 150;
    let consecutiveFailures = 0;

    for (let i = 0; i < maxPolls; i++) {
      await new Promise((r) => setTimeout(r, pollInterval));
      if (cancelledRef.current) return;

      try {
        const res = await apiFetch("/api/llama/updates/install/status");
        if (!res.ok) { consecutiveFailures++; continue; }
        consecutiveFailures = 0;

        const progress: { phase: string; percent: number; error: string | null } = await res.json();

        if (progress.phase === "downloading") setDownloadProgress(progress.percent);
        setPhase(progress.phase as Phase);

        if (progress.phase === "complete") {
          await Promise.all([fetchMeta(), fetchBuilds()]);
          const freshCheck = await apiFetch("/api/llama/updates/check").catch(() => null);
          if (freshCheck?.ok) setCheckResult(await freshCheck.json());
          setFeedbackMsg("Update installed \u2014 server restarted");
          return;
        }
        if (progress.phase === "error") {
          setInstallError(progress.error ?? "Installation failed");
          return;
        }
      } catch {
        consecutiveFailures++;
        if (consecutiveFailures > 15) {
          try {
            const statusRes = await apiFetch("/api/llama/updates/status");
            if (statusRes.ok) {
              const freshMeta = await statusRes.json();
              setMeta(freshMeta);
              if (freshMeta.current?.build && freshMeta.current.build !== (meta?.current?.build ?? 0)) {
                setPhase("complete");
                setFeedbackMsg(`Updated to b${freshMeta.current.build} \u2014 server restarted`);
                await fetchBuilds();
                return;
              }
            }
          } catch { /* still down */ }
          setPhase("error");
          setInstallError("Lost connection to server \u2014 click Check to verify");
          return;
        }
      }
    }

    setPhase("error");
    setInstallError("Install timed out \u2014 click Check to verify");
  }, [fetchMeta, fetchBuilds, meta]);

  const handleCancel = useCallback(() => {
    cancelledRef.current = true;
    setPhase("idle");
    setInstallError(null);
  }, []);

  /* ── Rollback ───────────────────────────────────────────────── */

  const handleRollback = useCallback(async () => {
    setRollingBack(true);
    setInstallError(null);
    setFeedbackMsg(null);
    try {
      const res = await apiFetch("/api/llama/updates/rollback", { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: "Rollback failed" }));
        throw new Error(body.error ?? "Rollback failed");
      }
      const result = await res.json();
      await Promise.all([fetchMeta(), fetchBuilds()]);
      setCheckResult(null);
      setPhase("idle");
      const buildNum = result.current?.build;
      setFeedbackMsg(`Rolled back to b${buildNum ?? "previous version"}`);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : "Rollback failed");
    } finally {
      setRollingBack(false);
    }
  }, [fetchMeta, fetchBuilds]);

  /* ── Switch build ───────────────────────────────────────────── */

  const handleSwitch = useCallback(async (buildNumber: number) => {
    setSwitching(buildNumber);
    setInstallError(null);
    setFeedbackMsg(null);
    try {
      const res = await apiFetch("/api/llama/updates/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ build: buildNumber }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: "Switch failed" }));
        throw new Error(body.error ?? "Switch failed");
      }
      await Promise.all([fetchMeta(), fetchBuilds()]);
      // Re-fetch info since binary path changed
      const infoRes = await apiFetch("/api/llama/updates/info").catch(() => null);
      if (infoRes?.ok) setInfo(await infoRes.json());
      setFeedbackMsg(`Switched to b${buildNumber}`);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : "Switch failed");
    } finally {
      setSwitching(null);
    }
  }, [fetchMeta, fetchBuilds]);

  /* ── Delete build ───────────────────────────────────────────── */

  const handleDelete = useCallback(async (buildNumber: number) => {
    setDeleting(buildNumber);
    setInstallError(null);
    try {
      const res = await apiFetch(`/api/llama/updates/builds/${buildNumber}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: "Delete failed" }));
        throw new Error(body.error ?? "Delete failed");
      }
      await fetchBuilds();
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(null);
    }
  }, [fetchBuilds]);

  /* ── Derived state ──────────────────────────────────────────── */

  const current = meta?.current;
  const previous = meta?.previous;
  const latest = checkResult?.latest;
  const updateAvailable = checkResult?.available === true;
  const isInstalling = phase === "checking" || phase === "downloading" || phase === "extracting" || phase === "installing";
  const canCancel = phase === "checking" || phase === "downloading";
  const repoUrl = info ? `https://github.com/${info.repo}` : null;

  /* ── Render ─────────────────────────────────────────────────── */

  // Loading state
  if (phase === "loading") {
    return (
      <div className={classes.loadingContainer}>
        <Loader size="sm" />
      </div>
    );
  }

  return (
    <div className={classes.root}>
      {/* ── Version comparison table ── */}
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

      {/* ── Status badges ── */}
      {!isInstalling && phase !== "confirm" && (
        <>
          {checkResult && !updateAvailable && phase === "idle" && !feedbackMsg && (
            <div className={classes.upToDate}>
              <IconCheck size={12} />
              <span>Up to date</span>
            </div>
          )}

          {updateAvailable && phase === "idle" && latest && !feedbackMsg && (
            <div className={classes.updateAvailable}>
              <div>
                <span>Update available{checkResult?.asset ? ` (${formatBytes(checkResult.asset.size)})` : ""}</span>
                {checkResult?.asset?.name && (
                  <div className={classes.assetName}>{checkResult.asset.name}</div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Confirmation panel ── */}
      {phase === "confirm" && checkResult?.latest && (
        <div className={classes.confirmPanel}>
          <div className={classes.confirmTitle}>
            Install b{checkResult.latest.build} ({shortCommit(checkResult.latest.commit)})?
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
              onClick={() => setPhase("idle")}
            >
              Cancel
            </Button>
            <Button
              className={classes.controlBtn}
              size="compact-xs"
              variant="light"
              color="teal"
              leftSection={<IconDownload size={12} />}
              onClick={handleInstall}
            >
              Install now
            </Button>
          </div>
        </div>
      )}

      {/* ── Progress ── */}
      {isInstalling && (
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
              onClick={handleCancel}
            >
              Cancel
            </Button>
          )}
        </div>
      )}

      {/* ── Feedback messages ── */}
      {feedbackMsg && phase !== "confirm" && !isInstalling && (
        <div className={classes.feedbackMsg}>
          <IconCheck size={12} />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {phase === "complete" && !feedbackMsg && (
        <div className={classes.feedbackMsg}>
          <IconCheck size={12} />
          <span>{FRIENDLY_PHASE.complete}</span>
        </div>
      )}

      {installError && (
        <div className={classes.errorText}>{installError}</div>
      )}

      {/* ── Controls (normal state) ── */}
      {!isInstalling && phase !== "confirm" && (
        <div className={classes.controls}>
          <Button
            className={classes.controlBtn}
            size="compact-xs"
            variant="light"
            leftSection={<IconRefresh size={12} />}
            onClick={handleCheck}
          >
            Check
          </Button>

          {updateAvailable && phase === "idle" && (
            <Button
              className={classes.controlBtn}
              size="compact-xs"
              variant="light"
              color="teal"
              leftSection={<IconDownload size={12} />}
              onClick={() => setPhase("confirm")}
            >
              Install
            </Button>
          )}

          {previous && (
            <Tooltip label={`Roll back to b${previous.build}`}>
              <Button
                className={classes.controlBtn}
                size="compact-xs"
                variant="light"
                color="orange"
                leftSection={<IconArrowBack size={12} />}
                onClick={handleRollback}
                loading={rollingBack}
              >
                Rollback
              </Button>
            </Tooltip>
          )}
        </div>
      )}

      {/* ── Installed builds (collapsible) ── */}
      {builds.length > 0 && (
        <div className={classes.detailsSection}>
          <button
            className={classes.detailsHeader}
            onClick={() => setBuildsOpen((o) => !o)}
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
                          onClick={() => handleSwitch(b.build)}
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
                          onClick={() => handleDelete(b.build)}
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
      )}

      {/* ── Details (collapsible) ── */}
      {(current || latest) && (
        <div className={classes.detailsSection}>
          <button
            className={classes.detailsHeader}
            onClick={() => setDetailsOpen((o) => !o)}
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
      )}
    </div>
  );
}
