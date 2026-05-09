/**
 * Logical message grouping + budget-aware oldest-first trimming.
 *
 * A "group" is a unit that must be kept or removed atomically — typically an
 * assistant turn plus all of its `role: "tool"` results.
 */

import type { ChatMessage } from "../../../types/index.js";
import { estimateMessagesTokens } from "./tokenEstimator.js";
import { truncateToolResults } from "./truncate.js";

/**
 * A logical message group that must be kept or removed atomically.
 *
 * Examples:
 * - A standalone user message: [user]
 * - An assistant response: [assistant]
 * - A tool call round: [assistant(tool_calls), tool, tool, ...]
 */
export interface MessageGroup {
  messages: ChatMessage[];
  tokens: number;
}

/**
 * Split a message array into logical groups that can be safely trimmed.
 * Tool result messages are always grouped with their preceding assistant message.
 */
export function buildGroups(messages: ChatMessage[]): MessageGroup[] {
  const groups: MessageGroup[] = [];
  let current: ChatMessage[] = [];

  for (const msg of messages) {
    if (msg.role === "tool") {
      // Tool results attach to the current group (their assistant parent)
      current.push(msg);
    } else {
      // Flush previous group
      if (current.length > 0) {
        groups.push({
          messages: current,
          tokens: estimateMessagesTokens(current),
        });
      }
      current = [msg];
    }
  }
  // Flush last group
  if (current.length > 0) {
    groups.push({
      messages: current,
      tokens: estimateMessagesTokens(current),
    });
  }

  return groups;
}

/**
 * Trim message history to fit within a token budget.
 *
 * Strategy:
 * 1. Always keep the system prompt (first group)
 * 2. Always keep the current turn (last user message + subsequent messages)
 * 3. Trim oldest conversation groups first (preserving assistant+tool pairs)
 * 4. If still over budget, truncate large tool result contents
 */
export function trimMessages(
  messages: ChatMessage[],
  maxTokens: number,
): ChatMessage[] {
  if (messages.length === 0) return messages;

  let currentTokens = estimateMessagesTokens(messages);
  if (currentTokens <= maxTokens) return messages;

  // Build logical groups
  const groups = buildGroups(messages);
  if (groups.length <= 1) return truncateToolResults(messages, maxTokens);

  // System prompt is always the first group
  const systemGroup = groups[0];

  // Find the last user message group (current turn start)
  let lastUserGroupIdx = -1;
  for (let i = groups.length - 1; i >= 1; i--) {
    if (groups[i].messages[0].role === "user") {
      lastUserGroupIdx = i;
      break;
    }
  }

  // Current turn: from last user group to end; old history: between system and current turn
  const currentTurnStart = lastUserGroupIdx > 0 ? lastUserGroupIdx : 1;
  const oldGroups = groups.slice(1, currentTurnStart);
  const currentGroups = groups.slice(currentTurnStart);

  // Progressively remove oldest groups
  const trimmed = [...oldGroups];
  while (trimmed.length > 0) {
    trimmed.shift();
    const candidate = [
      ...systemGroup.messages,
      ...trimmed.flatMap((g) => g.messages),
      ...currentGroups.flatMap((g) => g.messages),
    ];
    currentTokens = estimateMessagesTokens(candidate);
    if (currentTokens <= maxTokens) {
      return candidate;
    }
  }

  // All old history removed — try truncating tool results in remaining messages
  const minimal = [
    ...systemGroup.messages,
    ...currentGroups.flatMap((g) => g.messages),
  ];
  return truncateToolResults(minimal, maxTokens);
}
