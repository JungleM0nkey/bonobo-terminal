/**
 * Type definitions for the install pipeline state machine.
 *
 * Phase contract:
 *   - "advance"  → driver moves to next phase, persists patch
 *   - "halt"     → driver stops without failing (awaiting_clarification or cancelled)
 *   - "fail"     → driver records failure; status becomes "failed"
 *
 * Phases never call each other directly. The driver in pipeline.ts owns
 * transitions. Each phase reads InstallRun state, does work, returns one of
 * three results.
 */

export type Phase =
  | "pending"
  | "resolving"
  | "selecting"
  | "downloading"
  | "benching"
  | "tuning"
  | "activating"
  | "done"
  | "failed"
  | "cancelled"
  | "awaiting_clarification";

export type Quality = "max" | "balanced" | "small";

export interface Candidate {
  repoId: string;
  trustTier: "official" | "trusted-requanter" | "community";
  variant: string;
  paramsB: number | null;
  fitsAtAll: boolean;
}

export interface InstallRun {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: Phase;
  query: string;
  quality: Quality;
  ctxTarget: number;
  candidateRepo: string | null;
  candidates: Candidate[] | null;
  chosenFile: string | null;
  chosenBytes: number | null;
  presetId: string | null;
  speedTps: number | null;
  tuneSummary: string | null;
  failedPhase: Phase | null;
  errorMessage: string | null;
  errorStack: string | null;
  bytesTotal: number | null;
  bytesDone: number | null;
}

export interface PipelineCtx {
  run: InstallRun;
  patch: (delta: Partial<InstallRun>) => Promise<void>;
}

export type PhaseResult =
  | { kind: "advance"; patch?: Partial<InstallRun> }
  | { kind: "halt"; reason: "awaiting_clarification" | "cancelled"; patch?: Partial<InstallRun> }
  | { kind: "fail"; error: Error; patch?: Partial<InstallRun> };

export type PipelineEvent =
  | { type: "phase"; runId: string; phase: Phase }
  | { type: "progress"; runId: string; bytesDone: number; bytesTotal: number }
  | { type: "log"; runId: string; level: "info" | "warn" | "error"; message: string }
  | { type: "done"; runId: string; presetId: string; tps: number };

export const TERMINAL_PHASES: ReadonlySet<Phase> = new Set([
  "done", "failed", "cancelled", "awaiting_clarification",
]);

export const RESTARTABLE_PHASES: ReadonlySet<Phase> = new Set([
  "benching", "tuning", "activating",
]);
