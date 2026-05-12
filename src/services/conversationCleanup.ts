/**
 * Frontend twin of the backend's `cleanupConversation` fan-out.
 *
 * Phase A of docs/roadmaps/2026-05-12-memory-leak-cleanup.md. The
 * conversation-removal path used to drop the Dexie row but left
 * `pendingFiles` (File blobs in RAM), `abortControllers`, the streaming
 * flag on `uiStore`, and any floating chat window for the conversation
 * dangling. This helper enumerates the registries so deletions release
 * every resource the conversation held.
 *
 * Wired into `conversationStore.removeConversation` BEFORE the in-memory
 * conversation entry is dropped, so in-flight teardown (abort + flush)
 * still sees the live entry.
 */

import { abortStream, deletePendingFile } from "../hooks/chat/useChat.js";
import { useUIStore } from "../stores/uiStore.js";
import { useToolStore } from "../stores/toolStore.js";
import { dropBody } from "./conversationBodies.js";

export function cleanupConversationLocal(id: string): void {
  // Abort the in-flight SSE stream (no-op if nothing is streaming).
  abortStream(id);

  // Release any held File blob (e.g., the project-picker stashed it).
  deletePendingFile(id);

  // Belt-and-suspenders: abortStream already clears the streaming flag,
  // but call it directly in case the abortControllers map missed the entry.
  useUIStore.getState().setStreaming(id, false);

  // Close any floating chat window pinned to this conversation. The store's
  // `closeFloatingChat` is itself a no-op when the convId isn't pinned, but
  // gate the call explicitly to match the spec.
  const ui = useUIStore.getState();
  if (ui.floatingChatWindows.has(id)) {
    ui.closeFloatingChat(id);
  }

  // Phase D1: scoped clear — only this conversation's tool results are dropped.
  useToolStore.getState().clearToolResults(id);

  // Phase D2: drop the cached body so the LRU doesn't retain a deleted conv.
  dropBody(id);
}
