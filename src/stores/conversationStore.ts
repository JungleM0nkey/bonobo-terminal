import { create } from "zustand";
import type { Conversation, ChatMessage, InlineToolCall, TokenStats, SourceCitation } from "../types/chat.js";
import { storageService } from "../services/storageService.js";
import { cleanupConversationLocal } from "../services/conversationCleanup.js";
import {
  getBody,
  loadBody,
  seedBody,
  mutateBody as mutateBodyCache,
  dropAllBodies,
  enforceLru,
  setPinChecker,
} from "../services/conversationBodies.js";
import { useUIStore } from "./uiStore.js";
import { getMaxRoundsCeiling } from "./serverConfigStore.js";

const EMPTY_MESSAGES: ChatMessage[] = [];

export interface ConversationStore {
  activeConversationId: string | null;
  conversations: Map<string, Conversation>;
  /** Phase D2: messages for the active conversation, lifted out of the
   *  conversations Map for selector granularity (streaming tokens don't
   *  churn the Map's identity). The body for the active id is also kept
   *  in the body cache so floating-window listeners see updates. */
  activeMessages: ChatMessage[];
  /** Identity guard — which convId does `activeMessages` belong to?
   *  May lag `activeConversationId` while the body is loading. */
  activeMessagesConvId: string | null;
  activeMessagesLoading: boolean;
  /** Flips true once the Dexie hydration in `useConversations` resolves
   *  (regardless of whether any rows were found). Surfaces whether an empty
   *  `conversations` Map means "not loaded yet" versus "loaded, no rows".
   *  Consumers like `ProjectDetail`'s tombstone detection must gate on this
   *  to avoid flashing every linked conversation as deleted during boot. */
  conversationsLoaded: boolean;
  markConversationsLoaded: () => void;
  /** Flip back to `false` before a fresh hydration pass. Without this, a
   *  remount after `clearAllConversations` would observe `loaded=true` while
   *  the Map is repopulating — tombstone detection in ProjectDetail would
   *  briefly flag every linked conversation as deleted. */
  resetConversationsLoaded: () => void;
  setActiveConversation: (id: string | null) => void;
  addConversation: (conv: Conversation) => void;
  bulkAddConversations: (convs: Conversation[]) => void;
  removeConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => void;
  clearAllConversations: () => void;
  /** Reorder conversations by writing new sortOrder values. */
  reorderConversations: (orderedIds: string[]) => void;
  /** Set the project association for a conversation (use "none" for explicit skip). */
  setConversationProject: (id: string, projectId: string) => void;
  /** Toggle plan mode for a conversation. Persists to Dexie. */
  setPlanMode: (id: string, enabled: boolean) => void;
  /** Override the per-turn streaming-round budget for a single conversation.
   *  Pass `null` (or `undefined`) to clear the override and fall back to
   *  `settingsStore.defaultMaxRounds`. Set by the Continue-CTA banner (Phase D)
   *  and auto-cleared after the continuation turn dispatches. Persists to Dexie. */
  setMaxRoundsOverride: (id: string, rounds: number | null) => void;
  addMessage: (conversationId: string, message: ChatMessage) => void;
  updateLastMessage: (conversationId: string, content: string) => void;
  updateLastMessageThinking: (conversationId: string, thinking: string) => void;
  removeLastMessage: (conversationId: string) => void;
  addLastMessageToolCalls: (conversationId: string, toolCalls: InlineToolCall[]) => void;
  updateLastMessageToolResult: (conversationId: string, toolCallId: string, result: string, status: "done" | "error") => void;
  updateToolCallProgress: (conversationId: string, toolCallId: string, progress: string) => void;
  /** Live-streaming preview of an authored-content tool arg (write_file/exec_script/exec_tool_chain).
   *  `partial` is the full accumulated value so far. Cleared when the tool completes.
   *  Creates a "running" placeholder if the tool call hasn't been added yet —
   *  deltas arrive BEFORE the eventual tool_calls SSE event. */
  updateToolCallStreamingArg: (conversationId: string, toolCallId: string, name: string, argName: string, partial: string) => void;
  updateLastMessageTokenStats: (conversationId: string, stats: TokenStats) => void;
  /** Append a per-tool-round usage snapshot to the last assistant message.
   *  Fired live from the SSE `round_usage` handler; persisted at end-of-turn
   *  via the existing `persistLastAssistantMessage` path. */
  appendLastMessageRoundUsage: (
    conversationId: string,
    round: { round: number; promptTokens: number; completionTokens: number; ms: number },
  ) => void;
  updateLastMessageSources: (conversationId: string, sources: SourceCitation[]) => void;
  updateLastMessageTiming: (
    conversationId: string,
    timing: { generationMs: number; stepCount: number }
  ) => void;
  /** Stash the `max_rounds_hit` SSE payload on the last assistant message so
   *  `<ChatMessage>` can render the Continue-CTA banner. */
  updateLastMessageMaxRoundsHit: (
    conversationId: string,
    data: ChatMessage["maxRoundsHit"],
  ) => void;
}

/* ── Body-routing helpers ──────────────────────────────────────────── */

/** Apply a mutation to the messages array for `conversationId`, routing through
 *  the active-messages slot (when convId matches) or the body cache. Also
 *  bumps `messageCount` on the meta entry when `countDelta` is non-zero.
 *
 *  Silent no-op when the conv isn't in the meta map (e.g., already deleted).
 *  Warns when the body isn't cached and isn't the active one — this signals a
 *  pin invariant violation (a stream wrote to an evicted conversation). */
function applyMessageMutation(
  state: ConversationStore,
  conversationId: string,
  fn: (msgs: ChatMessage[]) => ChatMessage[] | null,
  countDelta: number = 0,
): Partial<ConversationStore> | typeof state {
  const meta = state.conversations.get(conversationId);
  if (!meta) return state;

  // Compute new messages once so we can derive new count consistently.
  let result: { messages: ChatMessage[]; nextCount: number } | null = null;

  if (state.activeMessagesConvId === conversationId) {
    const next = fn(state.activeMessages);
    if (next === null) return state;
    // Write through to the body cache so `getBody()` stays the canonical
    // source of truth. Readers like `persistLastAssistantMessage`,
    // `historyForWire`, `regenerate`, and the export paths all source from
    // the body cache — without this write-through they observe stale data
    // for the active conv (assistant turns vanish on refresh; wire history
    // sent to the backend is empty).
    if (getBody(conversationId) !== undefined) {
      mutateBodyCache(conversationId, () => next);
    } else {
      seedBody(conversationId, next);
    }
    result = {
      messages: next,
      nextCount: countDelta === 0 ? meta.messageCount : Math.max(0, meta.messageCount + countDelta),
    };
  } else {
    const current = getBody(conversationId);
    if (!current) {
      // Pin invariant violation. Warn but don't crash; bodies for floating /
      // streaming convs are supposed to be cached for the entire write window.
      console.warn(
        `[conversationStore] message mutation for non-cached conv ${conversationId} — pin invariant violated`,
      );
      return state;
    }
    const next = fn(current);
    if (next === null) return state;
    mutateBodyCache(conversationId, () => next);
    result = {
      messages: next,
      nextCount: countDelta === 0 ? meta.messageCount : Math.max(0, meta.messageCount + countDelta),
    };
  }

  // Bump updatedAt + messageCount on the meta entry.
  const nextConversations = new Map(state.conversations);
  nextConversations.set(conversationId, {
    ...meta,
    updatedAt: Date.now(),
    messageCount: result.nextCount,
  });

  if (state.activeMessagesConvId === conversationId) {
    return { conversations: nextConversations, activeMessages: result.messages };
  }
  return { conversations: nextConversations };
}

/** Last-message helper. Returns null from `fn` to leave state unchanged. */
function applyLastMsgMutation(
  state: ConversationStore,
  conversationId: string,
  fn: (msg: ChatMessage) => ChatMessage,
): Partial<ConversationStore> | typeof state {
  return applyMessageMutation(state, conversationId, (msgs) => {
    if (msgs.length === 0) return null;
    const next = [...msgs];
    next[next.length - 1] = fn(next[next.length - 1]);
    return next;
  });
}

export const useConversationStore = create<ConversationStore>()(
  (set) => ({
    activeConversationId: null,
    conversations: new Map(),
    activeMessages: EMPTY_MESSAGES,
    activeMessagesConvId: null,
    activeMessagesLoading: false,
    conversationsLoaded: false,
    markConversationsLoaded: () => set({ conversationsLoaded: true }),
    resetConversationsLoaded: () => set({ conversationsLoaded: false }),
    setActiveConversation: (id) => {
      // Snapshot previous active id so we can release its hot slot to the LRU.
      const prev = useConversationStore.getState().activeMessagesConvId;
      set({ activeConversationId: id });
      if (id === null) {
        set({ activeMessages: EMPTY_MESSAGES, activeMessagesConvId: null, activeMessagesLoading: false });
        if (prev) enforceLru();
        return;
      }
      const cached = getBody(id);
      if (cached) {
        set({ activeMessages: cached, activeMessagesConvId: id, activeMessagesLoading: false });
        if (prev && prev !== id) enforceLru();
        return;
      }
      // Cache miss — load from Dexie. Show empty + loading until resolved.
      set({ activeMessages: EMPTY_MESSAGES, activeMessagesConvId: id, activeMessagesLoading: true });
      loadBody(id)
        .then((msgs) => {
          // Bail if the user switched away while we were loading.
          if (useConversationStore.getState().activeConversationId !== id) return;
          set({ activeMessages: msgs, activeMessagesConvId: id, activeMessagesLoading: false });
        })
        .catch(() => {
          if (useConversationStore.getState().activeConversationId !== id) return;
          set({ activeMessages: EMPTY_MESSAGES, activeMessagesConvId: id, activeMessagesLoading: false });
        });
      if (prev && prev !== id) enforceLru();
    },
    addConversation: (conv) =>
      set((state) => {
        const next = new Map(state.conversations);
        next.set(conv.id, conv);
        // New convs start with an empty body — seed the cache so the first
        // addMessage doesn't fault.
        if (getBody(conv.id) === undefined) seedBody(conv.id, []);
        return { conversations: next };
      }),
    bulkAddConversations: (convs) =>
      set((state) => {
        const next = new Map(state.conversations);
        for (const conv of convs) next.set(conv.id, conv);
        return { conversations: next };
      }),
    removeConversation: (id) =>
      set((state) => {
        // `cleanupConversationLocal` is the single fan-out point — it owns
        // dropping the body cache entry, aborting streams, and the rest.
        cleanupConversationLocal(id);
        const next = new Map(state.conversations);
        next.delete(id);
        const isActive = state.activeConversationId === id;
        return {
          conversations: next,
          activeConversationId: isActive ? null : state.activeConversationId,
          activeMessages: isActive ? EMPTY_MESSAGES : state.activeMessages,
          activeMessagesConvId: isActive ? null : state.activeMessagesConvId,
          activeMessagesLoading: isActive ? false : state.activeMessagesLoading,
        };
      }),
    renameConversation: (id, title) =>
      set((state) => {
        const conv = state.conversations.get(id);
        if (!conv) return state;
        const next = new Map(state.conversations);
        next.set(id, { ...conv, title, updatedAt: Date.now() });
        return { conversations: next };
      }),
    clearAllConversations: () => {
      dropAllBodies();
      set({
        conversations: new Map(),
        activeConversationId: null,
        activeMessages: EMPTY_MESSAGES,
        activeMessagesConvId: null,
        activeMessagesLoading: false,
      });
    },
    reorderConversations: (orderedIds) =>
      set((state) => {
        const next = new Map(state.conversations);
        for (let i = 0; i < orderedIds.length; i++) {
          const conv = next.get(orderedIds[i]);
          if (conv) next.set(orderedIds[i], { ...conv, sortOrder: i + 1 });
        }
        return { conversations: next };
      }),
    setConversationProject: (id, projectId) =>
      set((state) => {
        const conv = state.conversations.get(id);
        if (!conv) return state;
        const next = new Map(state.conversations);
        next.set(id, { ...conv, projectId });
        return { conversations: next };
      }),
    setPlanMode: (id, enabled) =>
      set((state) => {
        const conv = state.conversations.get(id);
        if (!conv) return state;
        const next = new Map(state.conversations);
        next.set(id, { ...conv, planMode: enabled });
        // Persist to Dexie — fire-and-forget
        void storageService.saveConversation({
          id: conv.id,
          title: conv.title,
          model: conv.model,
          cwd: conv.cwd,
          createdAt: conv.createdAt,
          updatedAt: conv.updatedAt,
          sortOrder: conv.sortOrder,
          projectId: conv.projectId,
          planMode: enabled,
          maxRoundsOverride: conv.maxRoundsOverride,
        });
        return { conversations: next };
      }),
    setMaxRoundsOverride: (id, rounds) =>
      set((state) => {
        const conv = state.conversations.get(id);
        if (!conv) return state;
        const clamped =
          rounds === null || rounds === undefined
            ? undefined
            : Math.max(1, Math.min(getMaxRoundsCeiling(), Math.floor(rounds)));
        const next = new Map(state.conversations);
        next.set(id, { ...conv, maxRoundsOverride: clamped });
        // Persist to Dexie — fire-and-forget
        void storageService.saveConversation({
          id: conv.id,
          title: conv.title,
          model: conv.model,
          cwd: conv.cwd,
          createdAt: conv.createdAt,
          updatedAt: conv.updatedAt,
          sortOrder: conv.sortOrder,
          projectId: conv.projectId,
          planMode: conv.planMode,
          maxRoundsOverride: clamped,
        });
        return { conversations: next };
      }),
    addMessage: (conversationId, message) =>
      set((s) => applyMessageMutation(s, conversationId, (msgs) => [...msgs, message], +1)),
    updateLastMessage: (conversationId, content) =>
      set((s) => applyLastMsgMutation(s, conversationId, (m) => ({ ...m, content }))),
    updateLastMessageThinking: (conversationId, thinking) =>
      set((s) => applyLastMsgMutation(s, conversationId, (m) => ({ ...m, thinking }))),
    removeLastMessage: (conversationId) =>
      set((s) =>
        applyMessageMutation(
          s,
          conversationId,
          (msgs) => (msgs.length === 0 ? null : msgs.slice(0, -1)),
          -1,
        ),
      ),
    addLastMessageToolCalls: (conversationId, toolCalls) =>
      set((s) =>
        applyLastMsgMutation(s, conversationId, (m) => {
          // Merge with any eager placeholders created by tool_call_delta events:
          // when a tool call already exists with the same id, replace it but
          // preserve its `streamingArgs` so the live preview survives until the
          // tool result arrives.
          const existing = m.inlineToolCalls ?? [];
          const merged = [...existing];
          for (const newCall of toolCalls) {
            const idx = merged.findIndex((tc) => tc.id === newCall.id);
            if (idx >= 0) {
              merged[idx] = { ...newCall, streamingArgs: existing[idx].streamingArgs };
            } else {
              merged.push(newCall);
            }
          }
          return { ...m, inlineToolCalls: merged };
        }),
      ),
    updateLastMessageToolResult: (conversationId, toolCallId, result, status) =>
      set((s) =>
        applyLastMsgMutation(s, conversationId, (m) => ({
          ...m,
          inlineToolCalls: (m.inlineToolCalls ?? []).map((tc) =>
            tc.id === toolCallId
              ? {
                  ...tc,
                  status,
                  streamingArgs: undefined,
                  ...(status === "error" ? { error: result } : { result }),
                }
              : tc,
          ),
        })),
      ),
    updateToolCallProgress: (conversationId, toolCallId, progress) =>
      set((s) =>
        applyLastMsgMutation(s, conversationId, (m) => ({
          ...m,
          inlineToolCalls: (m.inlineToolCalls ?? []).map((tc) =>
            tc.id === toolCallId ? { ...tc, progress } : tc,
          ),
        })),
      ),
    updateToolCallStreamingArg: (conversationId, toolCallId, name, argName, partial) =>
      set((s) =>
        applyLastMsgMutation(s, conversationId, (m) => {
          const calls = m.inlineToolCalls ?? [];
          const idx = calls.findIndex((tc) => tc.id === toolCallId);
          if (idx >= 0) {
            const next = [...calls];
            next[idx] = {
              ...next[idx],
              streamingArgs: { ...(next[idx].streamingArgs ?? {}), [argName]: partial },
            };
            return { ...m, inlineToolCalls: next };
          }
          // Eager placeholder so the live preview renders before tool_calls SSE.
          // addLastMessageToolCalls (later) merges by id and preserves streamingArgs.
          return {
            ...m,
            inlineToolCalls: [
              ...calls,
              {
                id: toolCallId,
                name,
                arguments: {},
                status: "running" as const,
                streamingArgs: { [argName]: partial },
              },
            ],
          };
        }),
      ),
    updateLastMessageTokenStats: (conversationId, stats) =>
      set((s) => applyLastMsgMutation(s, conversationId, (m) => ({ ...m, tokenStats: stats }))),
    appendLastMessageRoundUsage: (conversationId, round) =>
      set((s) =>
        applyLastMsgMutation(s, conversationId, (m) => {
          // Replace if a snapshot for this round already exists (e.g. retry),
          // otherwise append.
          const prev = m.roundUsage ?? [];
          const idx = prev.findIndex((r) => r.round === round.round);
          const next = idx >= 0
            ? [...prev.slice(0, idx), round, ...prev.slice(idx + 1)]
            : [...prev, round];
          return { ...m, roundUsage: next };
        }),
      ),
    updateLastMessageSources: (conversationId, sources) =>
      set((s) => applyLastMsgMutation(s, conversationId, (m) => ({ ...m, sources }))),
    updateLastMessageTiming: (conversationId, timing) =>
      set((s) =>
        applyLastMsgMutation(s, conversationId, (m) => ({
          ...m,
          generationMs: timing.generationMs,
          stepCount: timing.stepCount,
        })),
      ),
    updateLastMessageMaxRoundsHit: (conversationId, data) => {
      set((s) => applyLastMsgMutation(s, conversationId, (m) => ({ ...m, maxRoundsHit: data })));
      // F6: when the banner is dismissed (`data === undefined`) persist the
      // change so the next reload doesn't resurrect it. Other call sites
      // (streamCallbacks finalize) persist via `saveMessage` from their own
      // pipeline; this branch backfills the case the dismiss UI introduces.
      if (data === undefined) {
        const state = useConversationStore.getState();
        const msgs =
          state.activeMessagesConvId === conversationId
            ? state.activeMessages
            : getBody(conversationId) ?? [];
        const last = msgs[msgs.length - 1];
        if (last) void storageService.saveMessage(conversationId, last);
      }
    },
  }),
);

// Wire the pin predicate. Bodies stay loaded for active / floating / streaming
// conversations; the LRU only evicts unpinned entries.
setPinChecker((convId: string): boolean => {
  const cs = useConversationStore.getState();
  if (cs.activeConversationId === convId) return true;
  const ui = useUIStore.getState();
  if (ui.floatingChatWindows.has(convId)) return true;
  if (ui.streamingConversations.has(convId)) return true;
  return false;
});
