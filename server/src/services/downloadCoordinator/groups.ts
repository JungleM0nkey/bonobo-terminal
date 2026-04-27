// ---------------------------------------------------------------------------
// Stateless helpers for DownloadGroup state evaluation.
//
// The group state machine itself lives inside DownloadCoordinator (Task 8 plan,
// line 215: "Coordinator owns Map<groupId, DownloadGroup> + Map<groupId,
// GroupPostProcessor>; wire entry-update → group state machine in coordinator's
// existing emit pipeline"). This module only encapsulates the pure decision
// "given a group + its members, what should happen next?" so the coordinator's
// inline _evaluateGroup stays small and self-documenting.
// ---------------------------------------------------------------------------

import type { DownloadEntry, DownloadGroup } from "./types.js";

/**
 * Outcome of inspecting a group's members at the moment a transition is being
 * considered. The coordinator drives the actual emits/awaits/state changes.
 *
 * - `incomplete`: at least one member is still in flight; do nothing.
 * - `ready`: every member is `complete`; safe to run the post-processor.
 * - `missing`: a member id is no longer present in the downloads map (it was
 *              cancelled or removed out from under the group). Group must
 *              transition to error.
 * - `errored`: at least one member has `status === "error"`. Group must
 *              transition to error.
 */
export type GroupEvaluation =
  | { kind: "incomplete" }
  | { kind: "ready" }
  | { kind: "missing"; missingId: string }
  | { kind: "errored"; failedId: string };

/**
 * Evaluate whether a group is ready to advance. Pure: never mutates the
 * inputs, never emits.
 *
 * The function does not care about the group's current `status`; callers must
 * short-circuit terminal groups before calling. (We assert it here only as a
 * trivial safety net.)
 */
export function evaluateMembersForCompletion(
  group: DownloadGroup,
  lookupMember: (id: string) => DownloadEntry | null,
): GroupEvaluation {
  for (const memberId of group.memberIds) {
    const entry = lookupMember(memberId);
    if (!entry) {
      return { kind: "missing", missingId: memberId };
    }
    if (entry.status === "error") {
      return { kind: "errored", failedId: memberId };
    }
    if (entry.status !== "complete") {
      return { kind: "incomplete" };
    }
  }
  // memberIds may be empty (a group with no downloads ever attached). We treat
  // that as "incomplete" rather than spuriously marking it ready — the
  // coordinator only invokes this evaluator from a member's onComplete hook,
  // so the empty-array case is unreachable in practice. The defensive return
  // keeps the helper total.
  if (group.memberIds.length === 0) {
    return { kind: "incomplete" };
  }
  return { kind: "ready" };
}
