// ---------------------------------------------------------------------------
// ComfyUI WebSocket progress monitor — extracted from generateVideo.ts
// ---------------------------------------------------------------------------

import { createLogger } from "../../utils/logger.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { llamaManager } from "../../services/llama/index.js";
import { ltxService } from "../../services/ltx/index.js";
import { NODE_STAGES } from "./comfyuiWorkflow.js";

const log = createLogger("comfyui-progress");

const POLL_INTERVAL_MS = 3000;

export interface ComfyUIOutputFile {
  filename: string;
  subfolder: string;
  type: string;
}

export interface ComfyUIOutputs {
  outputFilename: string;
}

/**
 * Connect to ComfyUI WebSocket for real-time per-node progress, and poll
 * /history for completion. Returns when the workflow finishes and an output
 * video file is found.
 */
export async function monitorComfyUIProgress(
  baseUrl: string,
  clientId: string,
  promptId: string,
  onProgress: (stage: string) => void,
  signal?: AbortSignal,
  timeoutMs = 600_000,
  nodeStages: Record<string, string> = NODE_STAGES,
): Promise<ComfyUIOutputs> {
  const wsUrl = baseUrl.replace(/^http/, "ws") + `/ws?clientId=${clientId}`;
  let currentStage = "Queued";
  let samplingStep = "";
  let wsError: string | null = null;

  const ws = new WebSocket(wsUrl);

  ws.addEventListener("message", (event) => {
    try {
      const msg = JSON.parse(String(event.data)) as {
        type: string;
        data: Record<string, unknown>;
      };

      if (msg.type === "executing") {
        const nodeId = msg.data.node as string | null;
        if (nodeId !== null) {
          currentStage = nodeStages[nodeId] ?? `Node ${nodeId}`;
          samplingStep = "";
        }
      } else if (msg.type === "progress") {
        const value = msg.data.value as number;
        const max = msg.data.max as number;
        samplingStep = ` (step ${value}/${max})`;
      } else if (msg.type === "execution_error") {
        const errMsg = msg.data.exception_message as string | undefined;
        wsError = errMsg ?? "Workflow execution failed";
      }
    } catch { /* expected: unparseable WS messages */ }
  });

  ws.addEventListener("error", () => {
    log.warn("ComfyUI WebSocket error — falling back to poll-only progress");
  });

  // Poll /history for completion + report WebSocket-driven progress
  const deadline = Date.now() + timeoutMs;
  const startTime = Date.now();

  try {
    while (Date.now() < deadline) {
      if (signal?.aborted) {
        fetch(`${baseUrl}/interrupt`, { method: "POST" }).catch((err) => {
          log.warn(`ComfyUI interrupt failed: ${getErrorMessage(err)}`);
        });
        ltxService.scheduleShutdown();
        throw new Error("Video generation was cancelled");
      }

      if (wsError) {
        ltxService.scheduleShutdown();
        throw new Error(wsError);
      }

      llamaManager.markChunkReceived();

      // Report progress from WebSocket state
      const elapsed = Math.round((Date.now() - startTime) / 1000);
      onProgress(`${currentStage}${samplingStep} (${elapsed}s)`);

      // Poll history for output files (WebSocket doesn't provide filenames)
      try {
        const histResp = await fetch(`${baseUrl}/history/${promptId}`, {
          signal: AbortSignal.timeout(10_000),
        });
        if (histResp.ok) {
          const histData = await histResp.json() as Record<string, {
            outputs?: Record<string, {
              images?: Array<ComfyUIOutputFile>;
              videos?: Array<ComfyUIOutputFile>;
            }>;
            status?: { completed?: boolean; status_str?: string };
          }>;

          const entry = histData[promptId];
          if (entry) {
            const statusStr = entry.status?.status_str;
            if (statusStr === "error") {
              ltxService.scheduleShutdown();
              throw new Error("ComfyUI workflow execution failed. Check ComfyUI logs on the video-gen host.");
            }

            const outputs = entry.outputs ?? {};
            let outputFilename: string | null = null;

            for (const nodeOutput of Object.values(outputs)) {
              for (const arr of [nodeOutput.images ?? [], nodeOutput.videos ?? []]) {
                for (const item of arr) {
                  if (item.filename.endsWith(".mp4") || item.filename.endsWith(".gif") || item.filename.endsWith(".webm")) {
                    outputFilename = item.filename;
                    break;
                  }
                }
                if (outputFilename) break;
              }
              if (outputFilename) break;
            }

            if (outputFilename) {
              return { outputFilename };
            }
          }
        }
      } catch (err) {
        // Don't throw on poll errors — just warn and retry
        if (err instanceof Error && err.message === "Video generation was cancelled") throw err;
        log.warn(`History poll error: ${getErrorMessage(err)}`);
      }

      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }

    // Timeout
    ltxService.scheduleShutdown();
    fetch(`${baseUrl}/interrupt`, { method: "POST" }).catch((err) => {
      log.warn(`ComfyUI interrupt failed: ${getErrorMessage(err)}`);
    });
    throw new Error("Video generation timed out after 10 minutes");
  } finally {
    ws.close();
  }
}
