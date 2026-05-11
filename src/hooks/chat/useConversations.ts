import { useEffect, useCallback } from "react";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { storageService } from "../../services/storageService.js";
import { apiFetch } from "../../services/api.js";
import type { Conversation } from "../../types/chat.js";
import { abortStream, abortAllStreams } from "./useChat.js";

export function useConversations() {
  const conversations = useConversationStore((s) => s.conversations);
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const setActiveConversation = useConversationStore((s) => s.setActiveConversation);
  const addConversation = useConversationStore((s) => s.addConversation);
  const bulkAddConversations = useConversationStore((s) => s.bulkAddConversations);
  const removeConversation = useConversationStore((s) => s.removeConversation);
  const renameConv = useConversationStore((s) => s.renameConversation);
  const clearAll = useConversationStore((s) => s.clearAllConversations);
  const reorderConvs = useConversationStore((s) => s.reorderConversations);

  // Load conversations from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    const loadStart = performance.now();
    // Reset the loaded flag at the start of every hydration pass so a
    // remount after clearAllConversations doesn't briefly tombstone-flag
    // every linked conversation while the new Map is being repopulated.
    useConversationStore.getState().resetConversationsLoaded();
    storageService.listConversations().catch(() => [] as Awaited<ReturnType<typeof storageService.listConversations>>).then(async (stored) => {
      console.debug(`[useConversations] loading ${stored.length} conversations from IndexedDB`);
      const convs = [];
      for (const conv of stored) {
        if (cancelled) return;
        try {
          const msgStart = performance.now();
          const messages = await storageService.getMessages(conv.id);
          const msgMs = Math.round(performance.now() - msgStart);
          if (msgMs > 100) {
            console.warn(`[useConversations] slow load: ${conv.id} (${messages.length} msgs, ${msgMs}ms)`);
          }
          if (cancelled) return;
          convs.push({
            id: conv.id,
            title: conv.title,
            model: conv.model,
            cwd: conv.cwd,
            messages,
            createdAt: conv.createdAt,
            updatedAt: conv.updatedAt,
            sortOrder: conv.sortOrder ?? 0,
            projectId: conv.projectId,
            planMode: conv.planMode,
          });
        } catch (err) {
          console.warn(`Failed to load messages for conversation ${conv.id}:`, err);
        }
      }
      console.debug(`[useConversations] loaded ${convs.length} conversations in ${Math.round(performance.now() - loadStart)}ms`);
      if (!cancelled) {
        bulkAddConversations(convs);
        // Validate persisted activeConversationId — fall back to most recent
        const currentActive = useConversationStore.getState().activeConversationId;
        const loadedIds = new Set(convs.map((c) => c.id));
        if (currentActive && !loadedIds.has(currentActive)) {
          // Persisted ID no longer exists — pick most recent
          const mostRecent = convs.sort((a, b) => b.updatedAt - a.updatedAt)[0];
          useConversationStore.getState().setActiveConversation(mostRecent?.id ?? null);
        } else if (!currentActive && convs.length > 0) {
          // No active conversation — pick most recent
          const mostRecent = convs.sort((a, b) => b.updatedAt - a.updatedAt)[0];
          useConversationStore.getState().setActiveConversation(mostRecent.id);
        }
        // Mark hydration complete AFTER the Map is populated, so consumers
        // don't observe an empty Map + loaded=true combination during the
        // tick between writes (would falsely flag every conversation as
        // tombstoned in ProjectDetail).
        useConversationStore.getState().markConversationsLoaded();
      }
    });
    return () => { cancelled = true; };
  }, [bulkAddConversations]);

  const createConversation = useCallback(
    async (title: string = "New Chat") => {
      const planMode = useSettingsStore.getState().defaultPlanMode || undefined;
      const conv: Conversation = {
        id: crypto.randomUUID(),
        title,
        model: "",
        cwd: "",
        messages: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        sortOrder: Date.now(),
        planMode,
      };
      addConversation(conv);
      await storageService.saveConversation({
        id: conv.id,
        title: conv.title,
        model: conv.model,
        cwd: conv.cwd,
        createdAt: conv.createdAt,
        updatedAt: conv.updatedAt,
        sortOrder: conv.sortOrder,
        planMode: conv.planMode,
      });
      // Register with backend so server-side session state is initialized
      apiFetch("/api/conversations", {
        method: "POST",
        body: JSON.stringify({ id: conv.id, title: conv.title, cwd: conv.cwd }),
      }).catch(() => { /* best-effort — frontend IndexedDB is source of truth */ });
      setActiveConversation(conv.id);
      return conv.id;
    },
    [addConversation, setActiveConversation]
  );

  const deleteConversation = useCallback(
    async (id: string) => {
      // Abort any in-flight SSE stream before removing — prevents orphaned
      // streams from writing to a deleted conversation and leaking connections.
      abortStream(id);
      removeConversation(id);
      await storageService.deleteConversation(id);
      // Notify backend to clean up PTY sessions and server resources
      apiFetch(`/api/conversations/${id}`, { method: "DELETE" }).catch(() => {});
    },
    [removeConversation]
  );

  const renameConversation = useCallback(
    async (id: string, title: string) => {
      renameConv(id, title);
      const conv = useConversationStore.getState().conversations.get(id);
      if (conv) {
        await storageService.saveConversation({
          id: conv.id,
          title: conv.title,
          model: conv.model,
          cwd: conv.cwd,
          createdAt: conv.createdAt,
          updatedAt: conv.updatedAt,
          sortOrder: conv.sortOrder,
          planMode: conv.planMode,
        });
      }
    },
    [renameConv],
  );

  const clearAllConversations = useCallback(async () => {
    // Abort all in-flight SSE streams before clearing
    abortAllStreams();
    // Notify backend for each conversation to clean up PTY sessions
    for (const [id] of conversations) {
      apiFetch(`/api/conversations/${id}`, { method: "DELETE" }).catch(() => {});
    }
    clearAll();
    await storageService.clearAllConversations();
  }, [conversations, clearAll]);

  const sortedConversations = Array.from(conversations.values()).sort((a, b) => {
    // If both have explicit sortOrder > 0, sort by that (ascending)
    if (a.sortOrder > 0 && b.sortOrder > 0) return a.sortOrder - b.sortOrder;
    // If one has sortOrder and the other doesn't, explicit order wins
    if (a.sortOrder > 0) return -1;
    if (b.sortOrder > 0) return 1;
    // Fall back to updatedAt descending for un-migrated conversations
    return b.updatedAt - a.updatedAt;
  });

  const reorderConversations = useCallback(
    (orderedIds: string[]) => {
      reorderConvs(orderedIds);
      // Persist new sort orders to IndexedDB
      for (let i = 0; i < orderedIds.length; i++) {
        const conv = useConversationStore.getState().conversations.get(orderedIds[i]);
        if (conv) {
          storageService.saveConversation({
            id: conv.id,
            title: conv.title,
            model: conv.model,
            cwd: conv.cwd,
            createdAt: conv.createdAt,
            updatedAt: conv.updatedAt,
            sortOrder: i + 1,
            planMode: conv.planMode,
          });
        }
      }
    },
    [reorderConvs],
  );

  return {
    conversations: sortedConversations,
    activeConversationId,
    setActiveConversation,
    createConversation,
    deleteConversation,
    renameConversation,
    clearAllConversations,
    reorderConversations,
  };
}
