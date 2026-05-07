/**
 * Pure token-count estimation for text and message arrays.
 * Sync, dependency-free — safe to call in any context.
 */

import type { ChatMessage } from "../../../types/index.js";

/** Rough token estimate — blends between 3.5 (English/JSON) and 1.5 (CJK-heavy). */
export function estimateTokens(text: string): number {
  // Count non-ASCII chars (CJK, emoji, etc.) — these tend toward 1-2 chars/token
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) nonAscii++;
  }
  const ratio = nonAscii / (text.length || 1);
  const charsPerToken = 3.5 - ratio * 2.0;
  return Math.ceil(text.length / charsPerToken);
}

/** Estimate total tokens for a messages array. */
export function estimateMessagesTokens(messages: ChatMessage[]): number {
  let total = 0;
  for (const msg of messages) {
    // Role overhead (~4 tokens for role + formatting)
    total += 4;
    if (typeof msg.content === "string") {
      total += estimateTokens(msg.content);
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === "text") {
          total += estimateTokens(part.text);
        } else if (part.type === "image_url") {
          total += 85; // rough estimate for image token overhead
        }
      }
    }
    if (msg.tool_calls) {
      total += estimateTokens(JSON.stringify(msg.tool_calls));
    }
  }
  return total;
}
