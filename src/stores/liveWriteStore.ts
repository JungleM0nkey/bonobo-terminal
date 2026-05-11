/**
 * Tracks in-flight `write_file` tool calls so the ProjectCodeEditor can
 * subscribe by toolCallId and render the streaming content without touching
 * the chat message store (which would re-render the message list on every
 * delta flush).
 *
 * Lifecycle:
 *   1. SSE `tool_call_delta` → `upsertDelta(toolCallId, scriptId, partial)`.
 *      Status is "writing" by default.
 *   2. SSE `tool_result` → `finalize(toolCallId, "done" | "cancelled" | "error")`.
 *      A 5s timer then clears the entry so a re-opened editor doesn't read a
 *      stale terminal state. `clear(toolCallId)` removes the entry immediately
 *      and cancels the timer.
 *
 * Map identity is preserved across updates (a new Map per mutation) so Zustand
 * subscribers using `entries.get(id)` are notified correctly.
 */

import { create } from "zustand";

export type LiveWriteStatus = "writing" | "done" | "cancelled" | "error";

export interface LiveWriteEntry {
  toolCallId: string;
  scriptId: string;
  partial: string;
  status: LiveWriteStatus;
  startedAt: number;
}

interface LiveWriteStore {
  entries: Map<string, LiveWriteEntry>;
  upsertDelta: (toolCallId: string, scriptId: string, partial: string) => void;
  finalize: (toolCallId: string, status: Exclude<LiveWriteStatus, "writing">) => void;
  clear: (toolCallId: string) => void;
}

const cleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
const CLEANUP_DELAY_MS = 5000;

function clearTimer(toolCallId: string): void {
  const t = cleanupTimers.get(toolCallId);
  if (t !== undefined) {
    clearTimeout(t);
    cleanupTimers.delete(toolCallId);
  }
}

export const useLiveWriteStore = create<LiveWriteStore>()((set, get) => ({
  entries: new Map(),
  upsertDelta: (toolCallId, scriptId, partial) => {
    clearTimer(toolCallId);
    set((state) => {
      const existing = state.entries.get(toolCallId);
      const next = new Map(state.entries);
      next.set(toolCallId, {
        toolCallId,
        scriptId,
        partial,
        status: existing?.status === "writing" ? "writing" : "writing",
        startedAt: existing?.startedAt ?? Date.now(),
      });
      return { entries: next };
    });
  },
  finalize: (toolCallId, status) => {
    set((state) => {
      const existing = state.entries.get(toolCallId);
      if (!existing) return state;
      const next = new Map(state.entries);
      next.set(toolCallId, { ...existing, status });
      return { entries: next };
    });
    clearTimer(toolCallId);
    const timer = setTimeout(() => {
      cleanupTimers.delete(toolCallId);
      get().clear(toolCallId);
    }, CLEANUP_DELAY_MS);
    cleanupTimers.set(toolCallId, timer);
  },
  clear: (toolCallId) => {
    clearTimer(toolCallId);
    set((state) => {
      if (!state.entries.has(toolCallId)) return state;
      const next = new Map(state.entries);
      next.delete(toolCallId);
      return { entries: next };
    });
  },
}));

/**
 * Test helper — drains every cleanup timer so a Bun test process can exit
 * cleanly between cases. Production code should never need this.
 */
export function __resetLiveWriteStoreForTests(): void {
  for (const t of cleanupTimers.values()) clearTimeout(t);
  cleanupTimers.clear();
  useLiveWriteStore.setState({ entries: new Map() });
}
