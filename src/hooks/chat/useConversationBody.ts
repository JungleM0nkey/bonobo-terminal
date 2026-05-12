/**
 * useConversationBody — subscribe to a conversation's message body when
 * `convId` is not the active conversation. The active conversation's
 * messages are served by `useConversationStore(s => s.activeMessages)` for
 * selector granularity; this hook exists for floating windows and the
 * non-active full-message consumers landed in D2b.
 *
 * Returns `{ messages, loading }`. Mutations to the cached body (e.g., a
 * streaming write) propagate via the `subscribeBody` pub-sub so consumers
 * re-render without going through Zustand.
 */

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

  // Kick a load + subscribe.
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

  // Subscribe via useSyncExternalStore so streaming writes re-render.
  const messages = useSyncExternalStore(
    (notify) => {
      if (!convId) return () => {};
      return subscribeBody(convId, notify);
    },
    () => {
      if (!convId) return EMPTY;
      return getBody(convId) ?? EMPTY;
    },
    () => EMPTY,
  );

  return { messages, loading };
}
