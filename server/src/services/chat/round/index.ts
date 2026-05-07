/**
 * round/index.ts
 *
 * Barrel re-exporting all public symbols from the round/ subfolder.
 */

export type { RoundToolContext, RoundContext, RoundResult } from "./types.js";
export {
  RoundStateStore,
  MAX_TOOL_RESULT_CHARS,
  MAX_DISCOVERY_RESULT_CHARS,
  WRAP_UP_NUDGE_ROUND,
  DISCOVERY_TOOLS,
  isCliDiscoveryCommand,
} from "./roundState.js";
export { executeRound } from "./executeRound.js";
export { executeToolBatch } from "./toolBatchExecutor.js";
export { processStuckDetection } from "./stuckDetection.js";
export { classifyAndReportStreamError } from "./streamErrorClassifier.js";
