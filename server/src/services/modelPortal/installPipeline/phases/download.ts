/**
 * Download phase: kicks off a managed group download via the modelPortal
 * services and waits for the canonical terminal events emitted by the
 * group post-processor.
 *
 * Why event-driven and not poll-driven: the route subscriber in
 * `routes/models/catalog/models.ts` owns the group finalize / cancel paths.
 * Both evict the group from the in-memory map in the same microtask they
 * emit `download.complete` / `download.error`. A polling loop would always
 * observe `getGroup() === undefined` and report the meaningless
 * "group disappeared" — masking the real terminal status. See dump
 * `dump-366a5fa5-1777506388800.json` for the production failure mode.
 *
 * Cancellation: AbortSignal triggers `coord.cancelGroup()` which removes
 * partial files. Failure: download.error event surfaces the underlying
 * error (HF 5xx, IO, etc).
 *
 * Progress: a 500ms timer iterates the live member entries for `bytesDone`
 * patches. The snapshot may be stale immediately after eviction; that's
 * fine because the terminal event resolves the phase anyway.
 */

import { startModelDownload } from "../../download.js";
import { downloadCoordinator } from "../../../downloadCoordinator/index.js";
import { modelPortalEvents } from "../../events.js";
import type { PhaseResult, PipelineCtx } from "../types.js";

const PROGRESS_INTERVAL_MS = 500;

interface DownloadCompletePayload {
  bundleId: string;
  installedModel: { presetId: string };
}

interface DownloadErrorPayload {
  bundleId: string;
  downloadId?: string;
  filename?: string;
  error?: string;
  retriable?: boolean;
}

export async function downloadPhase(
  ctx: PipelineCtx,
  signal: AbortSignal,
): Promise<PhaseResult> {
  const { candidateRepo, chosenFile } = ctx.run;
  if (!candidateRepo || !chosenFile) {
    return {
      kind: "fail",
      error: new Error("downloadPhase: candidateRepo or chosenFile missing"),
    };
  }

  let bundleId: string;
  try {
    const start = await startModelDownload({
      repoId: candidateRepo,
      filename: chosenFile,
      includeMmproj: false,
    });
    bundleId = start.bundleId;
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }

  // Already aborted before listeners attached — cancel and bail.
  if (signal.aborted) {
    try { await downloadCoordinator.cancelGroup(bundleId); } catch { /* best-effort */ }
    return { kind: "halt", reason: "cancelled" };
  }

  return new Promise<PhaseResult>((resolve) => {
    let settled = false;
    let progressTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (progressTimer) {
        clearInterval(progressTimer);
        progressTimer = null;
      }
      modelPortalEvents.off("download.complete", onComplete);
      modelPortalEvents.off("download.error", onError);
      signal.removeEventListener("abort", onAbort);
    };

    const settleOnce = (result: PhaseResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    function onComplete(raw: unknown) {
      const payload = raw as DownloadCompletePayload;
      if (!payload || payload.bundleId !== bundleId) return;
      const presetId = payload.installedModel?.presetId;
      if (!presetId) {
        settleOnce({
          kind: "fail",
          error: new Error("download.complete missing installedModel.presetId"),
        });
        return;
      }
      settleOnce({ kind: "advance", patch: { presetId } });
    }

    function onError(raw: unknown) {
      const payload = raw as DownloadErrorPayload;
      if (!payload || payload.bundleId !== bundleId) return;
      const message = payload.error ?? "download failed";
      settleOnce({ kind: "fail", error: new Error(message) });
    }

    function onAbort() {
      downloadCoordinator.cancelGroup(bundleId).catch(() => { /* best-effort */ });
      settleOnce({ kind: "halt", reason: "cancelled" });
    }

    modelPortalEvents.on("download.complete", onComplete);
    modelPortalEvents.on("download.error", onError);
    signal.addEventListener("abort", onAbort, { once: true });

    // Progress patches: iterate the group's member entries for bytesDone
    // updates. We swallow patch errors — they're cosmetic; the terminal
    // event drives the phase outcome.
    const tickProgress = () => {
      if (settled) return;
      const group = downloadCoordinator.getGroup(bundleId);
      if (!group) return; // evicted or finalizing — terminal event will fire
      let bytesDone = 0;
      let bytesTotal = 0;
      for (const memberId of group.memberIds) {
        const entry = downloadCoordinator.getDownload(memberId);
        if (!entry) continue;
        bytesDone += entry.downloaded;
        bytesTotal += entry.total;
      }
      if (bytesTotal > 0) {
        ctx.patch({ bytesDone, bytesTotal }).catch(() => { /* best-effort */ });
      }
    };
    // Initial tick so bytesTotal lands before the first 500ms interval — a
    // fast-completing download (small file, hot CDN) can otherwise terminate
    // before the timer fires and leave bytesTotal=null in the run row.
    tickProgress();
    progressTimer = setInterval(tickProgress, PROGRESS_INTERVAL_MS);
  });
}
