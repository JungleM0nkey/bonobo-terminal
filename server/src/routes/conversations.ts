import { Hono } from "hono";
import { z } from "zod";
import { statSync } from "fs";
import { resolve } from "path";
import type { ConversationMeta } from "../types/index.js";
import { archiveConversation } from "../services/conversationArchiver.js";
import { destroySessionState } from "../services/sessionState.js";
import { ptyManager } from "../services/ptyManager.js";

const conversationRoutes = new Hono();

// In-memory store — will be replaced by frontend IndexedDB for persistence
// Backend only tracks active sessions
const conversations = new Map<string, ConversationMeta>();

const createConversationSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().optional(),
  model: z.string().optional(),
  cwd: z.string().optional(),
});

// GET /api/conversations
conversationRoutes.get("/conversations", (c) => {
  const list = Array.from(conversations.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  return c.json(list);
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

  conversations.set(conv.id, conv);
  return c.json(conv, 201);
});

// DELETE /api/conversations/:id
conversationRoutes.delete("/conversations/:id", async (c) => {
  const id = c.req.param("id");
  if (!conversations.has(id)) {
    return c.json({ error: "Not found" }, 404);
  }

  const conv = conversations.get(id);
  // Archive to MindBase before deleting (best-effort, never blocks deletion)
  await archiveConversation(id, conv?.title);

  conversations.delete(id);
  // Clean up associated resources
  ptyManager.destroySession(id);
  destroySessionState(id);
  return c.body(null, 204);
});

export { conversationRoutes };

export function getConversation(id: string): ConversationMeta | undefined {
  return conversations.get(id);
}
