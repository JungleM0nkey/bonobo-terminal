/**
 * transport/index.ts
 *
 * Barrel re-exporting the LLM transport layer.
 */

export { getStreamConfig, createRoundAbortController } from "./streamConfig.js";
export type { StreamRoundConfig } from "./streamConfig.js";

export { attemptLLMRequest } from "./attemptRequest.js";
export { attemptLocalFallback } from "./localFallback.js";
export { attemptAutoRestartRetry } from "./autoRestartRetry.js";

export type { LLMRequestParams, FallbackContext, LLMRequestResult } from "./types.js";

export {
  readLLMStream,
} from "./streamReader.js";
export type { LLMUsage, StreamCallbacks, StreamReadResult } from "./streamReader.js";
