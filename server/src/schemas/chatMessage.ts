/**
 * Shared Zod schemas for chat messages.
 *
 * Consolidates the message/history schema that was duplicated across
 * chat.ts, chat/upload route, and system.ts (memory-graph).
 */

import { z } from "zod";

/** Schema for a tool call object in API requests. */
export const toolCallSchema = z.object({
  id: z.string(),
  type: z.literal("function").default("function"),
  function: z.object({
    name: z.string(),
    arguments: z.string(),
  }),
});

/** Schema for a single chat message in API requests. */
export const chatMessageSchema = z.object({
  role: z.enum(["user", "assistant", "tool", "system"]),
  content: z.string().nullable(),
  tool_calls: z.array(toolCallSchema).optional(),
  tool_call_id: z.string().optional(),
  /** Client-side timing carried by the memory-graph request only.
   *  Optional so the existing chat endpoint accepts the same schema. */
  timestamp: z.number().optional(),
  generationMs: z.number().optional(),
  stepCount: z.number().optional(),
});

/** Schema for conversation history arrays. */
export const historySchema = z.array(chatMessageSchema).max(200);
