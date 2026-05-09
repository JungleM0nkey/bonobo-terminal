/**
 * Typed SSE emitter for chat-stream events.
 *
 * Wraps `writeSSE(string)` so call sites pass a `ChatSseEvent` (validated
 * by `ChatSseEventSchema` in `@bonobo/shared-schemas`) instead of an
 * untyped object literal. Adding a new event variant in
 * `shared/src/chatStream.ts` immediately surfaces compile errors at
 * every emission site that doesn't handle it.
 *
 * The terminal `[DONE]` sentinel is intentionally NOT a member of the
 * union; emit it by calling `writeSSE("[DONE]")` directly.
 */

import type { ChatSseEvent } from "@bonobo/shared-schemas";

export type ChatSseWriter = (data: string) => Promise<void>;

/** Serialize and write a typed chat SSE event. */
export async function emitChatEvent(
  writeSSE: ChatSseWriter,
  event: ChatSseEvent,
): Promise<void> {
  await writeSSE(JSON.stringify(event));
}
