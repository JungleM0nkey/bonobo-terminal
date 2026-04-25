/**
 * One-shot backfill: derive `type` field from existing `tags` array and
 * populate it on every point in the collection. Idempotent — safe to re-run.
 *
 * Mapping (per audit findings):
 *   payload.type already set              → skip (counted as `skipped`)
 *   tags ⊇ ["knowledge-base"]             → type: "documentChunk"
 *                                           (additionally, if tags ⊇ ["document-summary"]
 *                                            also set isSummary: true)
 *   tags ⊇ ["session-archive"]            → type: "conversationArchive"
 *   else (no tags or unrecognised tags)   → type: "fact"
 *
 * Called from lifecycle.initKnowledge() AFTER ensureCollection. Counts
 * scanned/updated/skipped and logs the totals at info level.
 */

import type { QdrantClient } from "@qdrant/js-client-rest";
import { createLogger } from "../../../utils/logger.js";
import { getErrorMessage } from "../../../utils/errorMessage.js";

const log = createLogger("knowledge:backfill");

const SCROLL_PAGE_SIZE = 500;
const SET_PAYLOAD_BATCH_SIZE = 100;

export interface BackfillStats {
  scanned: number;
  updated: number;
  skipped: number;
  failed: number;
}

interface BackfillUpdate {
  id: string | number;
  payload: { type: string; isSummary?: boolean };
}

/**
 * Stable payload signature independent of V8/Bun key-insertion order.
 * Sorts keys before serialising so payloads with identical fields always
 * produce the same grouping key regardless of object construction order.
 */
function payloadSignature(payload: Record<string, unknown>): string {
  const sortedKeys = Object.keys(payload).sort();
  return JSON.stringify(sortedKeys.map((k) => [k, payload[k]]));
}

export async function backfillTypeField(
  client: QdrantClient,
  collection: string,
): Promise<BackfillStats> {
  const stats: BackfillStats = { scanned: 0, updated: 0, skipped: 0, failed: 0 };
  let offset: string | number | null | undefined = undefined;

  do {
    const page = await client.scroll(collection, {
      limit: SCROLL_PAGE_SIZE,
      with_payload: true,
      ...(offset != null ? { offset } : {}),
    });

    const updates: BackfillUpdate[] = [];

    for (const point of page.points ?? []) {
      stats.scanned++;
      const payload = (point.payload ?? {}) as Record<string, unknown>;

      if (typeof payload.type === "string") {
        stats.skipped++;
        continue;
      }

      const tags = Array.isArray(payload.tags) ? (payload.tags as string[]) : [];
      const update: BackfillUpdate = { id: point.id, payload: { type: "fact" } };

      if (tags.includes("knowledge-base")) {
        update.payload.type = "documentChunk";
        if (tags.includes("document-summary")) {
          update.payload.isSummary = true;
        }
      } else if (tags.includes("session-archive")) {
        update.payload.type = "conversationArchive";
      }
      // else default "fact" already set

      updates.push(update);
    }

    // Group updates by payload signature — most points fall into one group ("fact"),
    // so this collapses many setPayload calls into just a few.
    const byPayload = new Map<string, BackfillUpdate[]>();
    for (const u of updates) {
      const key = payloadSignature(u.payload);
      const list = byPayload.get(key) ?? [];
      list.push(u);
      byPayload.set(key, list);
    }

    for (const [, group] of byPayload) {
      for (let i = 0; i < group.length; i += SET_PAYLOAD_BATCH_SIZE) {
        const batch = group.slice(i, i + SET_PAYLOAD_BATCH_SIZE);
        try {
          await client.setPayload(collection, {
            wait: true,
            points: batch.map((u) => u.id),
            payload: batch[0]!.payload,
          });
          stats.updated += batch.length;
        } catch (err) {
          log.warn(`Backfill setPayload batch failed: ${getErrorMessage(err)}`);
          stats.failed += batch.length;
        }
      }
    }

    const rawOffset = page.next_page_offset;
    offset =
      typeof rawOffset === "string" || typeof rawOffset === "number"
        ? rawOffset
        : null;
  } while (offset != null);

  return stats;
}
