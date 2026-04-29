/**
 * Wire DownloadCoordinator group-level events to the modelPortalEvents bus.
 *
 * Lives under routes/_shared/ because it is a route-layer relay (translates
 * coordinator transport-level events into the SSE-facing modelPortalEvents
 * shape consumed by routes/models.ts). Only routes/models.ts wires it during
 * Phase 10 — once Task 10 migrates HF model downloads from Bundle to
 * DownloadGroup, the legacy `downloadManager.on("update", ...)` block is
 * retired and this becomes the sole bridge.
 *
 * Design notes:
 * - We do NOT relay `group:complete`. Per the Phase 10 spec, the
 *   post-processor body owns emitting `download.complete` because it carries
 *   the `installedModel` data the coordinator does not see.
 * - `group:update` only matters when the group transitions to "verifying";
 *   the same event also fires on member-add (status === "downloading"), which
 *   we deliberately ignore.
 * - For `group:error`, we set `downloadId = groupId` as a sentinel: a
 *   coordinator-level group failure (member errored / cancelled / missing)
 *   has no single member id to attribute. Post-processor SHA-mismatch
 *   failures emit their own `download.error` with the real member id.
 */

import type { DownloadCoordinator } from "../../services/downloadCoordinator/coordinator.js";
import type { DownloadGroup } from "../../services/downloadCoordinator/types.js";
import type { EventEmitter } from "events";

/**
 * Read meta.primaryFilename defensively. Task 10 will populate this when it
 * creates HF model groups; until then (and for any non-hf-model groups that
 * skip it), we emit an empty string rather than crash.
 */
function readPrimaryFilename(group: DownloadGroup): string {
  const fn = group.meta.primaryFilename;
  return typeof fn === "string" ? fn : "";
}

/**
 * Subscribe `events` to `coord`'s group-event stream. Idempotency is the
 * caller's problem — invoke once at module load.
 */
export function wireGroupEventRelay(
  coord: DownloadCoordinator,
  events: EventEmitter,
): void {
  coord.on("group:update", (groupId: string, group: DownloadGroup) => {
    // Only the verifying transition is interesting: group:update also fires
    // on member-add (status === "downloading"), which doesn't need any
    // SSE-side notification.
    if (group.status !== "verifying") return;

    events.emit("download.verifying", {
      bundleId: groupId,
      filename: readPrimaryFilename(group),
    });
  });

  coord.on("group:error", (groupId: string, group: DownloadGroup) => {
    events.emit("download.error", {
      bundleId: groupId,
      // Group-level failures (member errored / cancelGroup) have no single
      // member id to blame; sentinel to the groupId. Post-processor SHA
      // failures will emit their own download.error with the real member id.
      downloadId: groupId,
      filename: readPrimaryFilename(group),
      error: group.error ?? "Group failed",
      retriable: true,
    });
  });
}
