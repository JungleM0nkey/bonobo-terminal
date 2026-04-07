/**
 * conversationLock.ts
 *
 * Per-conversation mutex that prevents concurrent request corruption.
 * Each conversation ID gets an independent promise chain; callers await
 * the previous holder and receive a release callback.
 */

const conversationLocks = new Map<string, Promise<unknown>>();

export async function acquireConversationLock(conversationId: string): Promise<() => void> {
  // Read the current tail and synchronously replace it before any await
  const prev = conversationLocks.get(conversationId) ?? Promise.resolve();
  let release!: () => void;
  const next = prev.then(() => new Promise<void>((r) => { release = r; }));
  conversationLocks.set(conversationId, next); // synchronous — no race window
  await prev;
  return () => {
    if (conversationLocks.get(conversationId) === next) {
      conversationLocks.delete(conversationId);
    }
    release();
  };
}
