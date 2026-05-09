/**
 * loop/index.ts
 *
 * Barrel re-exporting all public symbols from the loop/ subfolder.
 */

export type { CompressAndTrimParams, CompressAndTrimResult } from "./compressAndTrimContext.js";
export { compressAndTrimContext } from "./compressAndTrimContext.js";

export type { PostRoundAction, PostRoundOutcomeParams } from "./postRoundOutcome.js";
export { handlePostRoundOutcome } from "./postRoundOutcome.js";

export type { LoopOutcome, RoundLoopDeps } from "./runRoundLoop.js";
export { runRoundLoop } from "./runRoundLoop.js";
