import { useEffect, useCallback } from "react";
import { useAppStore } from "../stores/appStore";
import { storageService } from "../services/storageService";
import { apiFetch } from "../services/api";
import type { Conversation } from "../types/chat";

export function useConversations() {
  const conversations = useAppStore((s) => s.conversations);
  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const setActiveConversation = useAppStore((s) => s.setActiveConversation);
  const addConversation = useAppStore((s) => s.addConversation);
  const bulkAddConversations = useAppStore((s) => s.bulkAddConversations);
  const removeConversation = useAppStore((s) => s.removeConversation);
  const clearAll = useAppStore((s) => s.clearAllConversations);

  // Load conversations from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    storageService.listConversations().then(async (stored) => {
      const convs = [];
      for (const conv of stored) {
        if (cancelled) return;
        try {
          const messages = await storageService.getMessages(conv.id);
          if (cancelled) return;
          convs.push({
            id: conv.id,
            title: conv.title,
            model: conv.model,
            cwd: conv.cwd,
            messages,
            createdAt: conv.createdAt,
            updatedAt: conv.updatedAt,
          });
        } catch (err) {
          console.warn(`Failed to load messages for conversation ${conv.id}:`, err);
        }
      }
      if (!cancelled) {
        bulkAddConversations(convs);
      }
    });
    return () => { cancelled = true; };
  }, [bulkAddConversations]);

  const createConversation = useCallback(
    async (title: string = "New Chat") => {
      const conv: Conversation = {
        id: crypto.randomUUID(),
        title,
        model: "",
        cwd: "",
        messages: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      addConversation(conv);
      await storageService.saveConversation({
        id: conv.id,
        title: conv.title,
        model: conv.model,
        cwd: conv.cwd,
        createdAt: conv.createdAt,
        updatedAt: conv.updatedAt,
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
      removeConversation(id);
      await storageService.deleteConversation(id);
      // Notify backend to clean up PTY sessions and server resources
      apiFetch(`/api/conversations/${id}`, { method: "DELETE" }).catch(() => {});
    },
    [removeConversation]
  );

  const clearAllConversations = useCallback(async () => {
    // Notify backend for each conversation to clean up PTY sessions
    for (const [id] of conversations) {
      apiFetch(`/api/conversations/${id}`, { method: "DELETE" }).catch(() => {});
    }
    clearAll();
    await storageService.clearAllConversations();
  }, [conversations, clearAll]);

  const sortedConversations = Array.from(conversations.values()).sort(
    (a, b) => b.updatedAt - a.updatedAt
  );

  return {
    conversations: sortedConversations,
    activeConversationId,
    setActiveConversation,
    createConversation,
    deleteConversation,
    clearAllConversations,
  };
}
