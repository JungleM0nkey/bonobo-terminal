/**
 * GroupStateMachine — drives a download group through its terminal
 * transitions when its members finish.
 *
 * Owns the verifying → complete / error transitions and the precise event
 * ordering that consumers depend on. State is read from the injected
 * {@link GroupRegistry}; per-member lookups go through a callback so this
 * module never imports the store directly.
 *
 * The coordinator wires `emit` to its own EventEmitter so subscribers
 * continue to attach to a single object.
 */

import type { DownloadEntry, DownloadGroup } from "./types.js";
import { evaluateMembersForCompletion } from "./groups.js";
import type { GroupRegistry } from "./groupRegistry.js";

export type GroupEventName = "group:update" | "group:complete" | "group:error";

export type GroupEventEmitter = (
  event: GroupEventName,
  groupId: string,
  group: DownloadGroup,
) => void;

export class GroupStateMachine {
  constructor(
    private readonly registry: GroupRegistry,
    private readonly lookupMember: (id: string) => DownloadEntry | null,
    private readonly emit: GroupEventEmitter,
  ) {}

  /**
   * Drive a group through its terminal transitions when one of its members
   * finishes. Idempotent on already-terminal groups.
   *
   * Event ordering when the LAST member completes:
   *   1. (caller) emits per-member `update` with status === "complete"
   *   2. group → "verifying"; emit `group:update`
   *   3. await postProcessor(group, members)
   *   4. group → "complete"; emit `group:complete`
   * If the processor throws, step 4 is replaced by:
   *   4'. group → "error"; emit `group:error`  (the throw is swallowed —
   *       observable via the event)
   * If a member is missing or errored, the group goes straight to "error".
   */
  async evaluate(groupId: string): Promise<void> {
    const group = this.registry.get(groupId);
    if (!group) return;
    if (group.status === "complete" || group.status === "error") return;

    const evalResult = evaluateMembersForCompletion(group, this.lookupMember);

    switch (evalResult.kind) {
      case "incomplete":
        return;
      case "missing":
        this.fail(groupId, `Member ${evalResult.missingId} removed`);
        return;
      case "errored":
        this.fail(groupId, `Member ${evalResult.failedId} failed`);
        return;
      case "ready":
        break;
      default: {
        const _exhaustive: never = evalResult;
        throw new Error(`unhandled evaluation result: ${JSON.stringify(_exhaustive)}`);
      }
    }

    // All members complete → run the post-processor (if any).
    const members = group.memberIds
      .map((id) => this.lookupMember(id))
      .filter((m): m is DownloadEntry => m != null);

    const processor = this.registry.getPostProcessor(group);

    if (!processor) {
      // No verifying step: skip straight to complete.
      group.status = "complete";
      this.emit("group:complete", group.id, group);
      return;
    }

    group.status = "verifying";
    this.emit("group:update", group.id, group);

    try {
      await processor(group, members);
      // Re-check; cancelGroup may have raced us.
      const stillTracked = this.registry.get(groupId);
      if (!stillTracked || stillTracked.status === "error") return;
      group.status = "complete";
      this.emit("group:complete", group.id, group);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Don't go through fail() — we already mutated group.status to
      // "verifying" and want a precise message ordering here.
      const stillTracked = this.registry.get(groupId);
      if (!stillTracked || stillTracked.status === "error") return;
      group.status = "error";
      group.error = message;
      this.emit("group:error", group.id, group);
    }
  }

  /**
   * Transition a group to error and emit `group:error`. No-ops if the group
   * is unknown or already terminal — safe to call from multiple member-failure
   * paths without risking a double emit.
   */
  fail(groupId: string, reason: string): void {
    const group = this.registry.get(groupId);
    if (!group) return;
    if (group.status === "complete" || group.status === "error") return;
    group.status = "error";
    group.error = reason;
    this.emit("group:error", group.id, group);
  }
}
