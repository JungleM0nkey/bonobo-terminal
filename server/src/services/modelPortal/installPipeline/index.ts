/**
 * Public surface for install pipeline. External callers must import from here,
 * not from store/, phases/, pipeline.ts directly. Keeps the boundary stable
 * if internals get reshuffled.
 */

export type {
  Phase,
  Quality,
  Candidate,
  InstallRun,
  PipelineCtx,
  PhaseResult,
  PipelineEvent,
} from "./types.js";

export {
  startPipeline,
  cancelPipeline,
  resumeOrphans,
  isPipelineActive,
  getActiveRunId,
} from "./pipeline.js";

export {
  createInstallRun,
  getInstallRun,
  listInstallRuns,
  listActiveInstallRuns,
} from "./store/installRunsDb.js";

export { installPipelineEvents } from "./events.js";

export {
  selectQuant,
  type QuantCandidate,
  type HardwareSnapshot,
  type SelectorKnobs,
  type QuantPick,
} from "./phases/selectQuant.js";
