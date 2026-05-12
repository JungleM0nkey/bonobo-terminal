/**
 * Unified per-conversation cleanup fan-out.
 *
 * Phase A of docs/roadmaps/2026-05-12-memory-leak-cleanup.md. Replaces the
 * partial inline cleanup in `DELETE /api/conversations/:id` and gives the
 * approval-handler last-disconnect path a single function to call.
 *
 * Each per-conversation registry (PTY sessions, session state, telemetry ring
 * buffer, approve-all-turn flag) owns an idempotent `clear*(id)` helper. This
 * module exists solely to enumerate them so we never again add a new
 * Map<convId, …> and forget to wire its cleanup.
 */

import { ptyManager } from "./ptyManager.js";
import { destroySessionState } from "./sessionState.js";
import { clearTelemetry } from "./telemetryCollector.js";
import { clearApproveAllForTurn } from "../ws/approvalHandler.js";

/**
 * Tear down every per-conversation in-memory registry for `id`.
 * Idempotent: safe to call for unknown ids (each downstream helper is
 * a `Map.delete` / `Set.delete` which is a no-op on miss).
 *
 * TODO: when `progressStore.ts` lands on main, add `clearProgress(id)` to
 * this fan-out.
 */
export function cleanupConversation(id: string): void {
  ptyManager.destroySession(id);
  destroySessionState(id);
  clearTelemetry(id);
  clearApproveAllForTurn(id);
}
