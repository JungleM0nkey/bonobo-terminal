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

interface UpdateInfo {
  repo: string;
  variant: BinaryVariant;
  binaryPath: string;
  managed: boolean;
}

interface UpdateCheckResult {
  available: boolean;
  current: VersionInfo | null;
  latest: { build: number; commit: string; tag: string } | null;
  asset: { name: string; url: string; size: number } | null;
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

  /* ── Data fetching ──────────────────────────────────────────── */

  const fetchMeta = useCallback(async () => {
    try {
      const res = await apiFetch("/api/llama/updates/status");
      if (res.ok) setMeta(await res.json());
    } catch { /* unreachable */ }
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

      // Also fetch metadata (includes lastCheckAt)
      await fetchMeta();
      if (!cancelled) setPhase("idle");
    })();
    return () => { cancelled = true; };
  }, [fetchMeta]);

  /* ── Check for updates ──────────────────────────────────────── */

  const handleCheck = useCallback(async () => {
    setPhase("idle");
    setCheckResult(null);
    setInstallError(null);
    setFeedbackMsg(null);

    // Use a local "checking" indicator without changing phase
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

    // 1. Fire install request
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

    // 2. Poll install progress every 2s until complete or error
    const pollInterval = 2000;
    const maxPolls = 150; // 5 min max
    let consecutiveFailures = 0;

    for (let i = 0; i < maxPolls; i++) {
      await new Promise((r) => setTimeout(r, pollInterval));
      if (cancelledRef.current) return;

      try {
        const res = await apiFetch("/api/llama/updates/install/status");
        if (!res.ok) { consecutiveFailures++; continue; }
        consecutiveFailures = 0;

        const progress: { phase: string; percent: number; error: string | null } = await res.json();

        // Update UI from poll
        if (progress.phase === "downloading") setDownloadProgress(progress.percent);
        setPhase(progress.phase as Phase);

        if (progress.phase === "complete") {
          await fetchMeta();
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
        // Server may be restarting — tolerate up to 15 consecutive failures (30s)
        if (consecutiveFailures > 15) {
          // Check if version changed (install may have completed during restart)
          try {
            const statusRes = await apiFetch("/api/llama/updates/status");
            if (statusRes.ok) {
              const freshMeta = await statusRes.json();
              setMeta(freshMeta);
              if (freshMeta.current?.build && freshMeta.current.build !== (meta?.current?.build ?? 0)) {
                setPhase("complete");
                setFeedbackMsg(`Updated to b${freshMeta.current.build} \u2014 server restarted`);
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
  }, [fetchMeta, meta]);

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
      await fetchMeta();
      setCheckResult(null);
      setPhase("idle");
      const buildNum = result.current?.build;
      setFeedbackMsg(`Rolled back to b${buildNum ?? "previous version"}`);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : "Rollback failed");
    } finally {
      setRollingBack(false);
    }
  }, [fetchMeta]);

  /* ── Derived state ──────────────────────────────────────────── */

  const current = meta?.current;
  const previous = meta?.previous;
  const latest = checkResult?.latest;
  const updateAvailable = checkResult?.available === true;
  const isInstalling = phase === "checking" || phase === "downloading" || phase === "extracting" || phase === "installing";
  const canCancel = phase === "checking" || phase === "downloading";
  const repoUrl = info ? `https://github.com/${info.repo}` : null;

  /* ── Render ─────────────────────────────────────────────────── */

  // E6: Loading state
  if (phase === "loading") {
    return (
      <div className={classes.loadingContainer}>
        <Loader size="sm" />
      </div>
    );
  }

  return (
    <div className={classes.root}>
      {/* ── E5/E7: Version comparison table ── */}
      <div className={classes.versionTable}>
        {/* Installed */}
        <div className={classes.versionRow}>
          <span className={classes.versionLabel}>installed</span>
          {current ? (
            <span className={classes.versionValue}>
              b{current.build}
              <span className={classes.commitHash}>{shortCommit(current.commit)}</span>
            </span>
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
            </a>
          ) : (
            <span className={classes.versionMeta}>checking...</span>
          )}
        </div>

        {/* Installed at */}
        {current?.installedAt && (
          <div className={classes.versionRow}>
            <span className={classes.versionLabel}>installed at</span>
            <span className={classes.versionMeta}>{formatDate(current.installedAt)}</span>
          </div>
        )}

        {/* Binary */}
        {info?.binaryPath && (
          <div className={classes.versionRow}>
            <span className={classes.versionLabel}>binary</span>
            <Tooltip label={info.binaryPath}>
              <span className={classes.versionMeta}>{basename(info.binaryPath)}</span>
            </Tooltip>
          </div>
        )}

        {/* E4: Variant */}
        {info?.variant && (
          <div className={classes.versionRow}>
            <span className={classes.versionLabel}>variant</span>
            <span className={classes.versionMeta}>{variantLabel(info.variant)}</span>
          </div>
        )}

        {/* Last check + E14 stale indicator */}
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

          {/* E14: update available with asset filename */}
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

      {/* ── E9: Confirmation panel ── */}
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

      {/* ── E11/E12: Progress ── */}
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
          {/* E10: Cancel button */}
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

      {/* ── E13: Feedback messages ── */}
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
