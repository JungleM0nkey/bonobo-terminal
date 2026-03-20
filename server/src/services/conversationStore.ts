/**
 * conversationStore.ts — In-memory conversation metadata store.
 *
 * Extracted from routes/conversations.ts to fix the cross-layer dependency
 * where chatOrchestrator (a service) was importing from a route module.
 * Both routes and services now import from this shared store.
 */

import type { ConversationMeta } from "../types/index.js";

const conversations = new Map<string, ConversationMeta>();

export function getConversation(id: string): ConversationMeta | undefined {
  return conversations.get(id);
}

export function setConversation(id: string, conv: ConversationMeta): void {
  conversations.set(id, conv);
}

export function deleteConversation(id: string): boolean {
  return conversations.delete(id);
}

export function hasConversation(id: string): boolean {
  return conversations.has(id);
}

export function listConversations(): ConversationMeta[] {
  return Array.from(conversations.values()).sort(
    (a, b) =>
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}
