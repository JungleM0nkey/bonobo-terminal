import { create } from "zustand";
import type { ExtendedToolCall, ToolResult } from "../types/tools.js";

export interface PendingToolCall {
  toolCall: ExtendedToolCall;
  resolve: (type: "tool:approve" | "tool:deny" | "tool:approve-all-remaining" | "tool:approve-all-turn") => void;
}

export interface PendingSudoRequest {
  requestId: string;
  command: string;
  resolve: (password: string | null) => void;
}

export interface ToolStore {
  pendingApprovals: Map<string, PendingToolCall>;
  toolResults: ToolResult[];
  sudoPrompt: PendingSudoRequest | null;
  addPendingApproval: (toolCall: ExtendedToolCall, resolve: (type: "tool:approve" | "tool:deny" | "tool:approve-all-remaining" | "tool:approve-all-turn") => void) => void;
  removePendingApproval: (toolCallId: string) => void;
  addToolResult: (result: ToolResult) => void;
  clearToolResults: () => void;
  setSudoPrompt: (prompt: PendingSudoRequest | null) => void;
}

export const useToolStore = create<ToolStore>()(
  (set) => ({
    pendingApprovals: new Map(),
    toolResults: [],
    sudoPrompt: null,
    addPendingApproval: (toolCall, resolve) =>
      set((state) => {
        const next = new Map(state.pendingApprovals);
        next.set(toolCall.id, { toolCall, resolve });
        return { pendingApprovals: next };
      }),
    removePendingApproval: (toolCallId) =>
      set((state) => {
        const next = new Map(state.pendingApprovals);
        next.delete(toolCallId);
        return { pendingApprovals: next };
      }),
    addToolResult: (result) =>
      set((state) => ({ toolResults: [...state.toolResults, result] })),
    clearToolResults: () => set({ toolResults: [] }),
    setSudoPrompt: (prompt) => set({ sudoPrompt: prompt }),
  })
);
