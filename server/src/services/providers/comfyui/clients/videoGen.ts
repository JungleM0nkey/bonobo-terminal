import type { VideoGenClient, VideoGenJob } from "../../../capabilities/contracts.js";
import { providerFetch, ProviderRequestError } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const SUBMIT_TIMEOUT_MS = 10_000;
const POLL_TIMEOUT_MS = 10_000;

interface SubmitResp {
  prompt_id?: string;
  number?: number;
  node_errors?: Record<string, unknown>;
}

interface HistoryEntry {
  status?: {
    completed?: boolean;
    status_str?: string;
    messages?: unknown[];
  };
  outputs?: Record<
    string,
    {
      videos?: Array<{ filename: string; subfolder?: string; type?: string }>;
      images?: Array<{ filename: string }>;
    }
  >;
}

/**
 * VideoGenClient backed by ComfyUI's REST API.
 *
 * `submit` POSTs the workflow graph to `/prompt`. ComfyUI returns
 * `{prompt_id, number, node_errors}`; we surface `prompt_id` as the jobId.
 * When the response is missing `prompt_id` we throw — and append the
 * `node_errors` payload if present, since it usually carries the actionable
 * failure (missing node type, bad inputs, etc).
 *
 * `getJob` polls `/history/{prompt_id}`. ComfyUI's history endpoint:
 *   - Returns `{}` (or 404 in some builds) for unknown / not-yet-started ids
 *     → we map to "queued".
 *   - Returns `{[id]: {status: {completed, status_str}, outputs}}` once the
 *     job is in the queue → we map `completed: true` to "completed",
 *     `status_str === "error"` to "failed", everything else to "running".
 *
 * Output URL: we walk `entry.outputs` and return the first node carrying a
 * `videos[0]`. ComfyUI emits `{filename, subfolder, type}` — we surface
 * `filename` directly (the consumer is responsible for resolving to a
 * fully-qualified URL via `/view?filename=...&subfolder=...&type=...`).
 * Format is derived from the file extension, defaulting to "mp4".
 *
 * This is polling-only; ComfyUI also exposes a WebSocket (`/ws`) for
 * per-node progress events but that's deferred to a follow-up.
 */
export function comfyuiVideoGenClient(handle: ServiceHandle): VideoGenClient {
  return {
    async submit(workflow) {
      const resp = await providerFetch<SubmitResp>(
        handle,
        "/prompt",
        {
          method: "POST",
          body: JSON.stringify({ prompt: workflow }),
        },
        { timeoutMs: SUBMIT_TIMEOUT_MS },
      );
      if (!resp.prompt_id) {
        const hasNodeErrors =
          resp.node_errors &&
          typeof resp.node_errors === "object" &&
          Object.keys(resp.node_errors).length > 0;
        throw new Error(
          `ComfyUI submit failed: no prompt_id in response${
            hasNodeErrors ? ` (node_errors: ${JSON.stringify(resp.node_errors)})` : ""
          }`,
        );
      }
      return { jobId: resp.prompt_id };
    },

    async getJob(jobId) {
      let resp: Record<string, HistoryEntry>;
      try {
        resp = await providerFetch<Record<string, HistoryEntry>>(
          handle,
          `/history/${encodeURIComponent(jobId)}`,
          { method: "GET" },
          { timeoutMs: POLL_TIMEOUT_MS },
        );
      } catch (err) {
        if (err instanceof ProviderRequestError && err.status === 404) {
          return { id: jobId, status: "queued" };
        }
        throw err;
      }
      const entry = resp[jobId];
      if (!entry) {
        return { id: jobId, status: "queued" };
      }
      if (entry.status?.completed) {
        let output: VideoGenJob["output"] = undefined;
        for (const node of Object.values(entry.outputs ?? {})) {
          if (node.videos?.[0]) {
            const v = node.videos[0];
            const ext = v.filename.split(".").pop();
            output = {
              url: v.filename,
              format: ext && ext.length > 0 ? ext : "mp4",
            };
            break;
          }
        }
        return { id: jobId, status: "completed", output };
      }
      const statusStr = entry.status?.status_str ?? "running";
      if (statusStr === "error") {
        return { id: jobId, status: "failed", error: "ComfyUI reported error" };
      }
      return { id: jobId, status: "running" };
    },
  };
}
