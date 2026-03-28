/**
 * Chat management commands: /clear
 */

import { useAppStore } from "../../stores/appStore";
import type { CommandResult } from "./types";

export function handleClearCommand(conversationId: string | null): CommandResult {
  if (conversationId) {
    useAppStore.getState().removeConversation(conversationId);
  }
  return { systemMessage: "Conversation cleared." };
}
