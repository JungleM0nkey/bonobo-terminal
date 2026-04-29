/**
 * Typed wrappers around /api/install-runs/* endpoints.
 *
 * Uses the shared apiFetch (auth-aware) for normal calls. The SSE subscription
 * lives in src/hooks/useInstallRun.ts and uses fetch + manual stream parse so
 * Authorization headers travel correctly (EventSource cannot send headers).
 */

import { apiFetch } from "./api.js";

export type InstallRunStatus =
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

export interface InstallRun {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: InstallRunStatus;
  query: string;
  quality: "max" | "balanced" | "small";
  ctxTarget: number;
  candidateRepo: string | null;
  candidates: Candidate[] | null;
  chosenFile: string | null;
  chosenBytes: number | null;
  presetId: string | null;
  speedTps: number | null;
  tuneSummary: string | null;
  failedPhase: string | null;
  errorMessage: string | null;
  bytesTotal: number | null;
  bytesDone: number | null;
}

export interface Candidate {
  repoId: string;
  trustTier: "official" | "trusted-requanter" | "community";
  variant: string;
  paramsB: number | null;
  fitsAtAll: boolean;
}

export async function fetchInstallRun(id: string): Promise<InstallRun> {
  const res = await apiFetch(`/api/install-runs/${id}`);
  if (!res.ok) throw new Error(`fetchInstallRun: ${res.status}`);
  return (await res.json()) as InstallRun;
}

export async function listInstallRuns(): Promise<{ active: InstallRun[]; recent: InstallRun[] }> {
  const res = await apiFetch(`/api/install-runs`);
  if (!res.ok) throw new Error(`listInstallRuns: ${res.status}`);
  return (await res.json()) as { active: InstallRun[]; recent: InstallRun[] };
}

export async function cancelInstallRun(id: string): Promise<void> {
  await apiFetch(`/api/install-runs/${id}/cancel`, { method: "POST" });
}
