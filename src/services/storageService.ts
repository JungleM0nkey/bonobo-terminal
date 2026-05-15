import Dexie, { type EntityTable } from "dexie";
import { serializeContent, deserializeContent } from "../types/chat";
import type { ChatMessage, InlineToolCall } from "../types/chat";
import { extractSources } from "@bonobo/ui";

/** Truncate tool result strings before saving to IndexedDB.
 *  Full results are ephemeral — the LLM already consumed them.
 *  Keep enough for display in the collapsed tool call detail view. */
const MAX_RESULT_CHARS = 500;
function truncateToolResults(calls: InlineToolCall[]): InlineToolCall[] {
  return calls.map((tc) => {
    if (!tc.result || tc.result.length <= MAX_RESULT_CHARS) return tc;
    return { ...tc, result: tc.result.slice(0, MAX_RESULT_CHARS) + "\n... [truncated for storage]" };
  });
}

interface StoredConversation {
  id: string;
  title: string;
  model: string;
  cwd: string;
  createdAt: number;
  updatedAt: number;
  /** Explicit tab-bar sort order (lower = more left). 0 = unset. */
  sortOrder: number;
  /** Project association — undefined = not asked, "none" = skipped, UUID = linked. */
  projectId?: string;
  /** Plan mode sticky per conversation. undefined treated as false. */
  planMode?: boolean;
  /** Per-conversation override for the streaming-round budget. When set,
   *  beats `settingsStore.defaultMaxRounds` for this conversation only.
   *  Surfaced via the Continue-CTA banner (Phase D) and the rounds slider. */
  maxRoundsOverride?: number;
}

interface StoredMessage {
  id: string;
  conversationId: string;
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  toolCalls?: string; // JSON serialized
  toolCallId?: string;
  inlineToolCalls?: string; // JSON serialized InlineToolCall[]
  timestamp: number;
  /** Preset metadata captured when the assistant message was created.
   *  Lets the chat header keep showing the model that produced the
   *  message even after the user switches presets. Assistant only. */
  model?: string;
  modelAvatarAuthor?: string | null;
  modelIsRemote?: boolean;
  modelRepoId?: string;
  /** Assistant-turn timing surfaced in the 3D memory-graph link detail. */
  generationMs?: number;
  stepCount?: number;
  /** Assistant-turn token totals from the SSE `usage` event. Flattened from
   *  `ChatMessage.tokenStats` so the 3D context-tree sidebar can show
   *  completion-tokens + tokens/sec on reloaded conversations. Null on
   *  legacy rows; the sidebar renders nothing for absent values. */
  tokensTotal?: number;
  tokensPerSec?: number;
  /** Per-tool-round usage snapshots, JSON-serialized. Only populated for
   *  multi-round turns (single-round turns inline everything in tokensTotal).
   *  Legacy rows hydrate as undefined. */
  roundUsage?: string;
  /** Phase D: serialized `max_rounds_hit` SSE payload. When present, the
   *  ChatMessage renders a Continue-CTA banner. JSON-encoded so legacy rows
   *  without the column simply hydrate as undefined. */
  maxRoundsHit?: string;
}

export interface StoredAvatar {
  /** HF org/user name — primary key. */
  author: string;
  avatarUrl: string | null;
  type: "org" | "user" | "unknown";
  cachedAt: number;
}

class BonoboTerminalDB extends Dexie {
  conversations!: EntityTable<StoredConversation, "id">;
  messages!: EntityTable<StoredMessage, "id">;
  avatars!: EntityTable<StoredAvatar, "author">;

  constructor() {
    super("terminal-assistant");

    this.version(1).stores({
      conversations: "id, updatedAt",
      messages: "id, conversationId, timestamp",
    });

    // v2: add sortOrder for custom tab-bar ordering. Existing rows default to 0,
    // which makes the sort fall back to updatedAt (preserving old behavior).
    this.version(2).stores({
      conversations: "id, updatedAt, sortOrder",
    }).upgrade((tx) => {
      return tx.table("conversations").toCollection().modify((conv: Record<string, unknown>) => {
        if (conv.sortOrder === undefined) conv.sortOrder = 0;
      });
    });

    // v3: avatar URL cache for ModelAvatar/AuthorAvatar across the app.
    // Backend has its own 6h TTL; this just survives reloads.
    this.version(3).stores({
      avatars: "author, cachedAt",
    });
  }
}

const db = new BonoboTerminalDB();

// Emergency escape hatch: ?reset-db in URL clears IndexedDB and reloads.
// Prevents permanent freeze from corrupted conversation data.
if (typeof window !== "undefined" && window.location.search.includes("reset-db")) {
  db.delete().then(() => {
    window.history.replaceState(null, "", window.location.pathname);
    window.location.reload();
  });
}

export const storageService = {
  async listConversations(): Promise<StoredConversation[]> {
    return db.conversations.orderBy("updatedAt").reverse().toArray();
  },

  /** Phase D2: list metadata + per-conv message counts in one pass.
   *  Counts come from a grouped scan of the `messages` table's
   *  `conversationId` index — no per-conv roundtrip. */
  async listConversationsWithCounts(): Promise<Array<StoredConversation & { messageCount: number }>> {
    const [convs, counts] = await Promise.all([
      db.conversations.orderBy("updatedAt").reverse().toArray(),
      (async () => {
        const acc = new Map<string, number>();
        await db.messages.orderBy("conversationId").keys((convId) => {
          const id = convId as unknown as string;
          acc.set(id, (acc.get(id) ?? 0) + 1);
        });
        return acc;
      })(),
    ]);
    return convs.map((c) => ({ ...c, messageCount: counts.get(c.id) ?? 0 }));
  },

  async getConversation(id: string): Promise<StoredConversation | undefined> {
    return db.conversations.get(id);
  },

  async saveConversation(conv: StoredConversation): Promise<void> {
    await db.conversations.put(conv);
  },

  async deleteConversation(id: string): Promise<void> {
    await db.transaction("rw", [db.conversations, db.messages], async () => {
      await db.messages.where("conversationId").equals(id).delete();
      await db.conversations.delete(id);
    });
  },

  async clearAllConversations(): Promise<void> {
    await db.transaction("rw", [db.conversations, db.messages], async () => {
      await db.messages.clear();
      await db.conversations.clear();
    });
  },

  async getMessages(conversationId: string): Promise<ChatMessage[]> {
    const stored = await db.messages
      .where("conversationId")
      .equals(conversationId)
      .sortBy("timestamp");

    return stored.map((m) => {
      const inlineToolCalls = m.inlineToolCalls ? JSON.parse(m.inlineToolCalls) : undefined;
      const sources = extractSources(inlineToolCalls);
      let maxRoundsHit: ChatMessage["maxRoundsHit"] | undefined;
      if (m.maxRoundsHit) {
        try {
          maxRoundsHit = JSON.parse(m.maxRoundsHit) as ChatMessage["maxRoundsHit"];
        } catch {
          // Corrupt row — drop the banner gracefully.
        }
      }
      let roundUsage: ChatMessage["roundUsage"] | undefined;
      if (m.roundUsage) {
        try {
          const parsed = JSON.parse(m.roundUsage);
          if (Array.isArray(parsed) && parsed.length > 0) {
            roundUsage = parsed as ChatMessage["roundUsage"];
          }
        } catch {
          // Corrupt row — drop the breakdown gracefully.
        }
      }
      return {
        id: m.id,
        role: m.role,
        content: deserializeContent(m.content),
        tool_calls: m.toolCalls ? JSON.parse(m.toolCalls) : undefined,
        tool_call_id: m.toolCallId,
        inlineToolCalls,
        sources: sources.length > 0 ? sources : undefined,
        timestamp: m.timestamp,
        model: m.model,
        modelAvatarAuthor: m.modelAvatarAuthor,
        modelIsRemote: m.modelIsRemote,
        modelRepoId: m.modelRepoId,
        generationMs: m.generationMs,
        stepCount: m.stepCount,
        tokenStats:
          m.tokensTotal != null || m.tokensPerSec != null
            ? {
                totalTokens: m.tokensTotal ?? 0,
                tokensPerSecond: m.tokensPerSec ?? 0,
              }
            : undefined,
        roundUsage,
        maxRoundsHit,
      };
    });
  },

  async saveMessage(conversationId: string, message: ChatMessage): Promise<void> {
    await db.messages.put({
      id: message.id,
      conversationId,
      role: message.role,
      content: serializeContent(message.content),
      toolCalls: message.tool_calls ? JSON.stringify(message.tool_calls) : undefined,
      toolCallId: message.tool_call_id,
      inlineToolCalls: message.inlineToolCalls ? JSON.stringify(truncateToolResults(message.inlineToolCalls)) : undefined,
      timestamp: message.timestamp,
      model: message.model,
      modelAvatarAuthor: message.modelAvatarAuthor,
      modelIsRemote: message.modelIsRemote,
      modelRepoId: message.modelRepoId,
      generationMs: message.generationMs,
      stepCount: message.stepCount,
      tokensTotal: message.tokenStats?.totalTokens,
      tokensPerSec: message.tokenStats?.tokensPerSecond,
      roundUsage:
        message.roundUsage && message.roundUsage.length > 0
          ? JSON.stringify(message.roundUsage)
          : undefined,
      maxRoundsHit: message.maxRoundsHit ? JSON.stringify(message.maxRoundsHit) : undefined,
    });

    await db.conversations
      .where("id")
      .equals(conversationId)
      .modify({ updatedAt: Date.now() });
  },

  async updateMessage(messageId: string, content: string): Promise<void> {
    await db.messages.update(messageId, { content });
  },

  // -------------------------------------------------------------------
  // Avatar URL cache (v3)
  // -------------------------------------------------------------------
  async listAvatars(): Promise<StoredAvatar[]> {
    return db.avatars.toArray();
  },

  async putAvatar(entry: StoredAvatar): Promise<void> {
    await db.avatars.put(entry);
  },

  async pruneAvatarsOlderThan(cutoffMs: number): Promise<void> {
    await db.avatars.where("cachedAt").below(cutoffMs).delete();
  },
};
