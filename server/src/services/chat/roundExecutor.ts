/**
 * roundExecutor.ts — re-export barrel (Phase 5 refactor)
 *
 * All implementation has moved to round/. This file is kept for
 * backward compatibility with external importers.
 */

export type { RoundToolContext, RoundContext, RoundResult } from "./round/index.js";
export {
  RoundStateStore,
  MAX_TOOL_RESULT_CHARS,
  MAX_DISCOVERY_RESULT_CHARS,
  WRAP_UP_NUDGE_ROUND,
  DISCOVERY_TOOLS,
  isCliDiscoveryCommand,
  executeRound,
  executeToolBatch,
  processStuckDetection,
  classifyAndReportStreamError,
} from "./round/index.js";
