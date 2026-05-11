/**
 * GroupRegistry — in-memory store for download groups, their post-processors,
 * and the in-flight cancellation flag set.
 *
 * Pure state container: it never emits, never reaches into per-member entries,
 * and never decides when a group should transition. Those concerns live on
 * the {@link GroupStateMachine} and the coordinator's group public API.
 *
 * Groups + postProcessors are intentionally NOT persisted across restarts —
 * member entries reload as `error` ("Server restarted") and the frontend
 * already treats missing groups as failed. Matches the legacy comment from
 * the old coordinator field block.
 */

import type {
  DownloadGroup,
  GroupKind,
  GroupPostProcessor,
} from "./types.js";

export class GroupRegistry {
  private groups = new Map<string, DownloadGroup>();
  /**
   * Single map keyed by either group id OR group kind. Per-group ids always
   * win over per-kind defaults — see {@link getPostProcessor}. The shape is
   * carried over verbatim from the legacy coordinator so existing callers
   * (and tests) need no changes.
   */
  private postProcessors = new Map<string, GroupPostProcessor>();
  /**
   * Group ids currently being torn down via cancelGroup(). While set, member
   * cancellations triggered by the fan-out loop must NOT re-fire a per-group
   * `group:error` emit — the outer cancelGroup owns that emit. Cleared when
   * cancelGroup returns.
   */
  private cancelling = new Set<string>();

  // -------------------------------------------------------------------------
  // Group lifecycle
  // -------------------------------------------------------------------------

  /**
   * Create + register a new group. The optional `postProcessor` is wired in
   * atomically so a group can never be observed without its processor.
   */
  create(opts: {
    kind: GroupKind;
    meta?: Record<string, unknown>;
    postProcessor?: GroupPostProcessor;
  }): DownloadGroup {
    const group: DownloadGroup = {
      id: crypto.randomUUID(),
      kind: opts.kind,
      memberIds: [],
      status: "downloading",
      startedAt: Date.now(),
      meta: opts.meta ?? {},
    };
    this.groups.set(group.id, group);
    if (opts.postProcessor) {
      this.postProcessors.set(group.id, opts.postProcessor);
    }
    return group;
  }

  /**
   * Register a post-processor for a group. Pass `{ kind }` for the per-kind
   * default (applies to every group of that kind) or `{ groupId }` for a
   * single-group override.
   */
  registerPostProcessor(
    target: { kind: GroupKind } | { groupId: string },
    fn: GroupPostProcessor,
  ): void {
    const key = "kind" in target ? target.kind : target.groupId;
    this.postProcessors.set(key, fn);
  }

  /**
   * Resolve the effective post-processor for a group. Per-group registrations
   * win over per-kind defaults; returns `undefined` when neither is set.
   */
  getPostProcessor(group: DownloadGroup): GroupPostProcessor | undefined {
    return this.postProcessors.get(group.id) ?? this.postProcessors.get(group.kind);
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  get(groupId: string): DownloadGroup | null {
    return this.groups.get(groupId) ?? null;
  }

  list(): DownloadGroup[] {
    return Array.from(this.groups.values());
  }

  /**
   * Linear scan over groups looking for `downloadId` in `memberIds`. Member
   * counts per group are small (≤4 typical for an HF model split) so a
   * dedicated reverse index isn't worth the bookkeeping cost yet.
   */
  findByMember(downloadId: string): DownloadGroup | null {
    for (const group of this.groups.values()) {
      if (group.memberIds.includes(downloadId)) return group;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------

  /**
   * Attach a member id to a group. Caller is responsible for verifying the
   * group exists + is still accepting members before calling — both checks
   * stay on the coordinator so the error messages live next to the public
   * API contract.
   */
  addMember(groupId: string, memberId: string): void {
    const group = this.groups.get(groupId);
    if (!group) return;
    group.memberIds.push(memberId);
  }

  // -------------------------------------------------------------------------
  // Cancellation suppression flag
  // -------------------------------------------------------------------------

  markCancelling(groupId: string): void {
    this.cancelling.add(groupId);
  }

  unmarkCancelling(groupId: string): void {
    this.cancelling.delete(groupId);
  }

  isCancelling(groupId: string): boolean {
    return this.cancelling.has(groupId);
  }

  // -------------------------------------------------------------------------
  // Teardown
  // -------------------------------------------------------------------------

  clear(): void {
    this.groups.clear();
    this.postProcessors.clear();
    this.cancelling.clear();
  }
}
