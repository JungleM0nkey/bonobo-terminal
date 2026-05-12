/**
 * Knowledge base commands: /save-knowledge
 */

import { useConversationStore } from "../../stores/conversationStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { exportChat } from "../knowledgeService";
import { getBody, loadBody } from "../conversationBodies.js";
import type { CommandResult } from "./types";

export async function handleSaveKnowledgeCommand(args: string, conversationId: string | null): Promise<CommandResult> {
  if (!conversationId) {
    return { systemMessage: "No active conversation to export." };
  }

  const conv = useConversationStore.getState().conversations.get(conversationId);
  if (!conv) {
    return { systemMessage: "Conversation has no messages to export." };
  }

  // Phase D2: messages live in the body cache, not on the meta entry.
  const body = getBody(conversationId) ?? (await loadBody(conversationId));
  if (body.length === 0) {
    return { systemMessage: "Conversation has no messages to export." };
  }

  // Parse optional "last N" argument
  let lastN: number | undefined;
  const match = args.match(/^last\s+(\d+)$/i);
  if (match) {
    lastN = parseInt(match[1], 10);
  }

  // Serialize messages to plain text (strip tool calls, images)
  const messages = body
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      role: m.role,
      content: typeof m.content === "string"
        ? m.content
        : (Array.isArray(m.content)
            ? (m.content as Array<{ type: string; text?: string }>)
                .filter((p) => p.type === "text" && p.text)
                .map((p) => p.text!)
                .join("\n") || "[non-text content]"
            : "[non-text content]"),
    }));

  if (messages.length === 0) {
    return { systemMessage: "No text messages to export." };
  }

  try {
    const result = await exportChat(conversationId, messages, lastN);
    if (result.duplicate) {
      return { systemMessage: "This conversation is already in the knowledge base.", toast: true };
    }
    // Notify KnowledgeView to refresh its document list
    useUIStore.getState().signalKnowledgeUpdated();
    return {
      systemMessage: `Saved to knowledge base: **${result.filename}** (${result.chunkCount} chunks)`,
      toast: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Export failed";
    return { systemMessage: `Failed to save: ${msg}` };
  }
}
