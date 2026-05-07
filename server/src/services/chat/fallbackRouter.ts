/**
 * fallbackRouter.ts — re-export barrel (Phase 4 refactor)
 *
 * Implementation has moved to transport/. This file exists for backwards
 * compatibility with external callers and tests.
 */

export {
  getStreamConfig,
  createRoundAbortController,
  attemptLLMRequest,
  attemptLocalFallback,
  attemptAutoRestartRetry,
} from "./transport/index.js";
export type {
  StreamRoundConfig,
  LLMRequestParams,
  FallbackContext,
  LLMRequestResult,
} from "./transport/index.js";
