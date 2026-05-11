/**
 * Thin selector on `liveWriteStore`. Returns `{ partial, status }` for the
 * given toolCallId, or `null` if no entry exists. Used by `ProjectCodeEditor`
 * in `live-write` mode to render the streaming doc without subscribing the
 * whole chat message list to ~80ms delta flushes.
 */

import { useLiveWriteStore, type LiveWriteEntry } from "../../stores/liveWriteStore";

export interface LiveWriteSubscriptionResult {
  partial: string;
  status: LiveWriteEntry["status"];
}

export function useLiveWriteSubscription(
  toolCallId: string | null | undefined,
): LiveWriteSubscriptionResult | null {
  return useLiveWriteStore((s) => {
    if (!toolCallId) return null;
    const entry = s.entries.get(toolCallId);
    if (!entry) return null;
    return { partial: entry.partial, status: entry.status };
  });
}
