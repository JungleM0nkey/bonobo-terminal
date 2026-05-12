import { useMemo } from "react";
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

/**
 * Phase D1 (docs/roadmaps/2026-05-12-memory-leak-cleanup.md). Tool results are
 * now keyed per conversation so deletion of a conversation can drop just its
 * slice (instead of nuking the whole array as a stop-gap), and so a single
 * long-running conversation can't grow this map without bound.
 *
 * The slice cap (`MAX_RESULTS_PER_CONV`) evicts oldest-first on each `addToolResult`
 * call. 200 is generous — the chat UI renders inline tool results inside
 * `ChatMessage.inlineToolCalls`, not from this store; this store is a side-channel
 * cache kept for future history/analytics surfaces, so the cap mostly guards
 * against an unbounded buildup if a consumer hooks back in.
 */
export const MAX_RESULTS_PER_CONV = 200;

export interface ToolStore {
  pendingApprovals: Map<string, PendingToolCall>;
  /** Per-conversation tool results. Use `getToolResults(convId)` / `useToolResultsForConv(convId)` to read. */
  toolResults: Map<string, ToolResult[]>;
  sudoPrompt: PendingSudoRequest | null;
  addPendingApproval: (toolCall: ExtendedToolCall, resolve: (type: "tool:approve" | "tool:deny" | "tool:approve-all-remaining" | "tool:approve-all-turn") => void) => void;
  removePendingApproval: (toolCallId: string) => void;
  /** Append a tool result, scoped to `convId`. Enforces a per-conversation cap of `MAX_RESULTS_PER_CONV`. */
  addToolResult: (convId: string, result: ToolResult) => void;
  /** Read the slice for a given conversation. Returns a stable empty array sentinel when absent. */
  getToolResults: (convId: string) => ToolResult[];
  /** Clear scoped to `convId` if provided; otherwise drops all slices. */
  clearToolResults: (convId?: string) => void;
  setSudoPrompt: (prompt: PendingSudoRequest | null) => void;
}

/** Stable empty-array sentinel so `getToolResults` doesn't churn identity for absent slices. */
const EMPTY: ToolResult[] = [];

export const useToolStore = create<ToolStore>()(
  (set, get) => ({
    pendingApprovals: new Map(),
    toolResults: new Map(),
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
    addToolResult: (convId, result) =>
      set((state) => {
        const next = new Map(state.toolResults);
        const current = next.get(convId) ?? [];
        // Cap with oldest-first eviction.
        const appended =
          current.length >= MAX_RESULTS_PER_CONV
            ? [...current.slice(current.length - MAX_RESULTS_PER_CONV + 1), result]
            : [...current, result];
        next.set(convId, appended);
        return { toolResults: next };
      }),
    getToolResults: (convId) => get().toolResults.get(convId) ?? EMPTY,
    clearToolResults: (convId) =>
      set((state) => {
        if (convId === undefined) {
          // Avoid emitting a fresh empty Map if there's nothing to clear — preserves selector identity.
          if (state.toolResults.size === 0) return state;
          return { toolResults: new Map() };
        }
        if (!state.toolResults.has(convId)) return state;
        const next = new Map(state.toolResults);
        next.delete(convId);
        return { toolResults: next };
      }),
    setSudoPrompt: (prompt) => set({ sudoPrompt: prompt }),
  })
);

/**
 * React hook returning the per-conversation tool result slice with stable
 * identity across renders that don't actually mutate the slice. Using
 * `useToolStore(s => s.toolResults.get(id))` directly would churn whenever any
 * other slice mutates (because the outer Map identity changes); this hook
 * pulls the slice through `useMemo` against the underlying array reference.
 */
export function useToolResultsForConv(convId: string): ToolResult[] {
  const slice = useToolStore((s) => s.toolResults.get(convId));
  return useMemo(() => slice ?? EMPTY, [slice]);
}
