/**
 * roundLoop.ts — re-export barrel (Phase 6 refactor)
 *
 * All implementation has moved to loop/. This file is kept for
 * backward compatibility with external importers.
 */

export type { LoopOutcome, RoundLoopDeps } from "./loop/index.js";
export { runRoundLoop } from "./loop/index.js";
