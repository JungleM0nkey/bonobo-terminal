/**
 * Download phase: kicks off a bundle download via existing modelPortal services,
 * polls until complete, finalizes (SHA verify + move + preset write).
 *
 * Cancellation: AbortSignal triggers cancelBundle() which removes partial files.
 * Failure: any throw becomes a fail result.
 */

import {
  startModelDownload,
  getBundle,
  finalizeBundle,
  cancelBundle,
} from "../../download.js";
import type { PhaseResult, PipelineCtx } from "../types.js";

const POLL_INTERVAL_MS = 500;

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

  while (true) {
    if (signal.aborted) {
      try {
        await cancelBundle(bundleId);
      } catch {
        /* swallow — best effort cleanup */
      }
      return { kind: "halt", reason: "cancelled" };
    }
    const bundle = getBundle(bundleId);
    if (!bundle) {
      return { kind: "fail", error: new Error(`bundle ${bundleId} disappeared`) };
    }

    const bytesDone = bundle.parts.reduce((acc, p) => acc + (p.size ?? 0), 0);
    const bytesTotal = bundle.sizeBytes;
    if (bytesTotal > 0) await ctx.patch({ bytesDone, bytesTotal });

    // Wait for `complete` only. Breaking on `verifying` and calling
    // finalizeBundle concurrently would race against the in-flight SHA pass.
    if (bundle.status === "complete") break;
    if (bundle.status === "error") {
      return {
        kind: "fail",
        error: new Error(`bundle ${bundleId} errored mid-download`),
      };
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  try {
    const installed = await finalizeBundle(bundleId);
    return { kind: "advance", patch: { presetId: installed.presetId } };
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }
}
