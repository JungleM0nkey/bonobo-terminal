import { useState, useEffect, useCallback, useRef } from "react";
import { apiFetch } from "../../../services/api";

/* ── Types ────────────────────────────────────────────────────── */

export interface VersionInfo {
  build: number;
  commit: string;
  tag: string;
  installedAt: string;
  asset: string;
}

export interface VersionMetadata {
  current: VersionInfo | null;
  previous: VersionInfo | null;
  lastCheckAt: string | null;
}

export interface BinaryVariant {
  backend: "cuda" | "vulkan" | "cpu";
  cudaVersion?: string;
  cudart: boolean;
  avx: string;
}

export interface SourceBuildInfo {
  commit: string;
  tag: string;
  date: string | null;
  path: string;
}

export interface UpdateInfo {
  repo: string;
  variant: BinaryVariant;
  binaryPath: string;
  managed: boolean;
  sourceBuild: SourceBuildInfo | null;
}

export interface UpdateCheckResult {
  available: boolean;
  current: VersionInfo | null;
  latest: { build: number; commit: string; tag: string; publishedAt: string } | null;
  asset: { name: string; url: string; size: number } | null;
}

export interface InstalledBuild {
  build: number;
  commit: string;
  dir: string;
  active: boolean;
  installedAt: string | null;
  asset: string | null;
  sizeBytes: number | null;
}

export type Phase =
  | "loading"   // mount: fetching /info + /check
  | "idle"
  | "confirm"   // install confirmation panel
  | "checking"
  | "downloading"
  | "extracting"
  | "installing"
  | "complete"
  | "error";

/* ── Hook ─────────────────────────────────────────────────────── */

export function useUpdateState() {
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

  const current = meta?.current ?? null;
  const previous = meta?.previous ?? null;
  const latest = checkResult?.latest ?? null;
  const updateAvailable = checkResult?.available === true;
  const isInstalling = phase === "checking" || phase === "downloading" || phase === "extracting" || phase === "installing";
  const canCancel = phase === "checking" || phase === "downloading";
  const repoUrl = info ? `https://github.com/${info.repo}` : null;

  return {
    // Raw state
    info,
    meta,
    checkResult,
    phase,
    installError,
    downloadProgress,
    feedbackMsg,
    rollingBack,
    detailsOpen,
    builds,
    buildsOpen,
    switching,
    deleting,

    // Derived state
    current,
    previous,
    latest,
    updateAvailable,
    isInstalling,
    canCancel,
    repoUrl,

    // State setters needed by UI
    setPhase,
    setDetailsOpen,
    setBuildsOpen,

    // Action handlers
    handleCheck,
    handleInstall,
    handleCancel,
    handleRollback,
    handleSwitch,
    handleDelete,
  };
}
