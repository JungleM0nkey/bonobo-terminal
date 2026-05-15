import { describe, it, expect, beforeEach } from "bun:test";
import { useConversationStore } from "../conversationStore.js";
import { getBody, __resetBodiesForTests } from "../../services/conversationBodies.js";
import type { ChatMessage, Conversation } from "../../types/chat.js";

function makeConv(id: string): Conversation {
  return {
    id,
    title: "test",
    model: "",
    cwd: "",
    messageCount: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    sortOrder: 0,
  };
}

function userMsg(id: string, content: string): ChatMessage {
  return { id, role: "user", content, timestamp: Date.now() };
}

function assistantMsg(id: string, content: string): ChatMessage {
  return { id, role: "assistant", content, timestamp: Date.now() };
}

beforeEach(() => {
  __resetBodiesForTests();
  useConversationStore.setState({
    activeConversationId: null,
    conversations: new Map(),
    activeMessages: [],
    activeMessagesConvId: null,
    activeMessagesLoading: false,
    conversationsLoaded: false,
  });
});

describe("conversationStore — body cache invariant for active conv", () => {
  it("addMessage on the ACTIVE conversation also writes through to the body cache", () => {
    // This is the regression test for the persistence bug:
    // streamCallbacks.persistLastAssistantMessage reads getBody() to decide
    // whether to write the assistant turn to Dexie. If the active conv's
    // mutations don't write through to the body cache, the assistant turn
    // is never persisted and disappears on refresh.
    const convId = "c1";
    const store = useConversationStore.getState();
    store.addConversation(makeConv(convId));
    store.setActiveConversation(convId);

    store.addMessage(convId, userMsg("u1", "hello"));
    store.addMessage(convId, assistantMsg("a1", ""));

    // activeMessages reflects both turns (the Zustand projection)…
    expect(useConversationStore.getState().activeMessages).toHaveLength(2);

    // …AND the body cache must reflect the same content, since downstream
    // readers (persistLastAssistantMessage, historyForWire, regenerate,
    // export) all source from getBody().
    const body = getBody(convId);
    expect(body).toBeDefined();
    expect(body).toHaveLength(2);
    expect(body![0].role).toBe("user");
    expect(body![1].role).toBe("assistant");
  });

  it("updateLastMessage on the active conversation writes through to the body cache", () => {
    const convId = "c1";
    const store = useConversationStore.getState();
    store.addConversation(makeConv(convId));
    store.setActiveConversation(convId);
    store.addMessage(convId, assistantMsg("a1", ""));

    store.updateLastMessage(convId, "streamed reply");

    const body = getBody(convId);
    expect(body?.[body.length - 1].content).toBe("streamed reply");
    expect(useConversationStore.getState().activeMessages[0].content).toBe("streamed reply");
  });

  it("removeLastMessage on the active conversation writes through to the body cache", () => {
    const convId = "c1";
    const store = useConversationStore.getState();
    store.addConversation(makeConv(convId));
    store.setActiveConversation(convId);
    store.addMessage(convId, userMsg("u1", "hi"));
    store.addMessage(convId, assistantMsg("a1", "hey"));

    store.removeLastMessage(convId);

    expect(getBody(convId)).toHaveLength(1);
    expect(useConversationStore.getState().activeMessages).toHaveLength(1);
  });
});
