/**
 * orchestrationPrep.ts — re-export barrel (Phase 7 refactor)
 *
 * All implementation has moved to prep/. This file is kept for
 * backward compatibility with external importers.
 */

export type { SamplingParams, PreOrchestrationParams, PreOrchestrationResult } from "./prep/index.js";
export { SWAP_WAIT_TIMEOUT_MS } from "./prep/index.js";
export { isConnectionError, estimateFallbackUsage, finalizeStream } from "./prep/index.js";
export { waitForModelReady, ensureModelReady, getActivePreset, useNativeToolCalling, resolveRemoteConfig } from "./prep/index.js";
export { prepareOrchestration } from "./prep/index.js";
