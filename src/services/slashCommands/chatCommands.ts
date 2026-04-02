/**
 * Chat management commands: /clear
 */

import { useConversationStore } from "../../stores/conversationStore.js";
import type { CommandResult } from "./types";

export function handleClearCommand(conversationId: string | null): CommandResult {
  if (conversationId) {
    useConversationStore.getState().removeConversation(conversationId);
  }
  return { systemMessage: "Conversation cleared." };
}
