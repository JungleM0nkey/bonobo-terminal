/**
 * prep/index.ts
 *
 * Barrel re-exporting all public symbols from the prep/ subfolder.
 */

// Types & constants
export type { SamplingParams, PreOrchestrationParams, PreOrchestrationResult } from "./types.js";
export { SWAP_WAIT_TIMEOUT_MS } from "./types.js";

// Request lifecycle helpers
export { isConnectionError, estimateFallbackUsage, finalizeStream } from "./requestHelpers.js";

// Model / preset helpers
export {
  waitForModelReady,
  ensureModelReady,
  getActivePreset,
  useNativeToolCalling,
  resolveRemoteConfig,
} from "./modelHelpers.js";

// Context assembly helpers
export {
  resizeImageContent,
  selectAndAugmentTools,
  gatherConditionalContext,
  assembleRequestPayload,
} from "./contextAssembly.js";

// Main preparation function
export { prepareOrchestration } from "./prepareOrchestration.js";
