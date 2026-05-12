/** Body access for non-active conversations (floating windows). The active
 *  conv reads `activeMessages` from the store directly for selector granularity. */

import { useEffect, useState, useSyncExternalStore } from "react";
import type { ChatMessage } from "../../types/chat.js";
import {
  getBody,
  loadBody,
  subscribeBody,
} from "../../services/conversationBodies.js";

const EMPTY: ChatMessage[] = [];

export interface UseConversationBodyResult {
  messages: ChatMessage[];
  loading: boolean;
}

export function useConversationBody(convId: string | null | undefined): UseConversationBodyResult {
  const [loading, setLoading] = useState<boolean>(() => {
    if (!convId) return false;
    return getBody(convId) === undefined;
  });

  useEffect(() => {
    if (!convId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    if (getBody(convId) === undefined) {
      setLoading(true);
      loadBody(convId)
        .catch(() => {
          // Swallow — typecheck-only; the cache stays empty and consumers
          // see [] until a future write succeeds.
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      setLoading(false);
    }
    return () => {
      cancelled = true;
    };
  }, [convId]);

  const messages = useSyncExternalStore(
    (notify) => (convId ? subscribeBody(convId, notify) : () => {}),
    () => (convId ? getBody(convId) ?? EMPTY : EMPTY),
    () => EMPTY,
  );

  return { messages, loading };
}
