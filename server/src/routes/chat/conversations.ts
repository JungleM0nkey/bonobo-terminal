import { Hono } from "hono";
import { z } from "zod";
import { statSync } from "fs";
import { resolve } from "path";
import type { ConversationMeta } from "../../types/index.js";
import { archiveConversation } from "../../services/conversationArchiver.js";
import { trackedTask } from "../../utils/trackedTask.js";
import { destroySessionState } from "../../services/sessionState.js";
import { ptyManager } from "../../services/ptyManager.js";
import {
  getConversation,
  setConversation,
  deleteConversation,
  hasConversation,
  listConversations,
} from "../../services/conversationStore.js";

const conversationRoutes = new Hono();

const createConversationSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().optional(),
  model: z.string().optional(),
  cwd: z.string().optional(),
});

// GET /api/conversations
conversationRoutes.get("/conversations", (c) => {
  return c.json(listConversations());
});

// POST /api/conversations
conversationRoutes.post("/conversations", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = createConversationSchema.safeParse(body);

  if (!parsed.success) {
    return c.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      400
    );
  }

  const home = process.env.HOME ?? process.cwd();
  const rawCwd = parsed.data.cwd ?? home;
  const cwd = resolve(rawCwd);

  // Validate CWD exists and is a directory
  try {
    const stat = statSync(cwd);
    if (!stat.isDirectory()) {
      return c.json({ error: "cwd is not a directory" }, 400);
    }
  } catch {
    return c.json({ error: "cwd does not exist" }, 400);
  }

  const conv: ConversationMeta = {
    id: parsed.data.id ?? crypto.randomUUID(),
    title: parsed.data.title ?? "New Conversation",
    model: parsed.data.model ?? "default",
    cwd,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  setConversation(conv.id, conv);
  return c.json(conv, 201);
});

// DELETE /api/conversations/:id
// Idempotent: returns 204 even if the conversation doesn't exist server-side
// (conversations are created client-first; after server restart the in-memory
// store is empty, but the frontend may still request cleanup).
conversationRoutes.delete("/conversations/:id", async (c) => {
  const id = c.req.param("id");

  if (hasConversation(id)) {
    const conv = getConversation(id);
    // Archive to Qdrant before deleting (best-effort, never blocks deletion)
    trackedTask(archiveConversation(id, conv?.title), "conversation:archive");
    deleteConversation(id);
  }

  // Always clean up associated resources (PTY, session state) regardless
  // of whether the conversation was in the server-side store
  ptyManager.destroySession(id);
  destroySessionState(id);
  return c.body(null, 204);
});

export { conversationRoutes };

// Re-export for backward compatibility
export { getConversation } from "../../services/conversationStore.js";
