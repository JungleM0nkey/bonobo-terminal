/**
 * Typed wrappers around /api/install-runs/* endpoints.
 *
 * Uses the shared apiFetch (auth-aware) for normal calls. SSE goes through a
 * raw EventSource because the EventSource API can't carry custom headers —
 * if the backend's auth middleware doesn't accept ?token= query strings on
 * the SSE route, this needs an upstream tweak (or a one-shot ticket route).
 */

import { apiFetch, getAuthToken } from "./api.js";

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

/** EventSource cannot send headers, so the token rides on the URL. */
export function installRunSseUrl(id: string): string {
  return `/api/install-runs/${id}/sse?token=${encodeURIComponent(getAuthToken() ?? "")}`;
}
