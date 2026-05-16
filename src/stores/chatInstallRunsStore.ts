/**
 * chatInstallRunsStore.ts
 *
 * Per-runId snapshot fed by `onInstallProgress` (Phase C3, 2026-05-13).
 * The chat UI subscribes here instead of /api/install-runs/:id/sse so a
 * single SSE channel (the chat stream itself) carries every signal the
 * inline progress card needs to render.
 *
 * Terminal phases trigger automatic cleanup after a short grace window
 * so completed runs don't accumulate forever in memory.
 */

import { create } from "zustand";
import { INSTALL_TERMINAL_PHASES, type InstallProgressEvent } from "@bonobo/shared-schemas";

const TERMINAL_GC_MS = 60_000;

export interface ChatInstallRun {
  runId: string;
  /** Conversation that owns this run. Set by streamCallbacks on first apply.
   *  Used by `ChatInstallChip` to scope its selector so a run from
   *  conversation A doesn't bleed into a chip rendered in conversation B. */
  conversationId?: string;
  phase: InstallProgressEvent["phase"];
  bytesDone: number | null;
  bytesTotal: number | null;
  message?: string;
  candidates?: InstallProgressEvent["candidates"];
  startedAt: number;
  updatedAt: number;
}

interface ChatInstallRunsState {
  runs: Map<string, ChatInstallRun>;
  apply: (evt: {
    runId: string;
    conversationId?: string;
    phase: InstallProgressEvent["phase"];
    bytesDone: number | null;
    bytesTotal: number | null;
    message?: string;
    candidates?: InstallProgressEvent["candidates"];
  }) => void;
  clear: (runId: string) => void;
}

export const useChatInstallRunsStore = create<ChatInstallRunsState>()((set) => ({
  runs: new Map(),
  apply: (evt) =>
    set((s) => {
      const now = Date.now();
      const existing = s.runs.get(evt.runId);
      const next = new Map(s.runs);
      next.set(evt.runId, {
        runId: evt.runId,
        conversationId: evt.conversationId ?? existing?.conversationId,
        phase: evt.phase,
        bytesDone: evt.bytesDone ?? existing?.bytesDone ?? null,
        bytesTotal: evt.bytesTotal ?? existing?.bytesTotal ?? null,
        message: evt.message ?? existing?.message,
        candidates: evt.candidates ?? existing?.candidates,
        startedAt: existing?.startedAt ?? now,
        updatedAt: now,
      });
      // Schedule GC for terminal phases (except awaiting_clarification —
      // that's interactive and persists until the user picks).
      if (
        (INSTALL_TERMINAL_PHASES as readonly string[]).includes(evt.phase) &&
        evt.phase !== "awaiting_clarification"
      ) {
        setTimeout(() => {
          // Re-read latest state — guard against a same-runId restart.
          const cur = useChatInstallRunsStore.getState().runs.get(evt.runId);
          if (!cur || cur.updatedAt > now) return;
          useChatInstallRunsStore.getState().clear(evt.runId);
        }, TERMINAL_GC_MS);
      }
      return { runs: next };
    }),
  clear: (runId) =>
    set((s) => {
      if (!s.runs.has(runId)) return {};
      const next = new Map(s.runs);
      next.delete(runId);
      return { runs: next };
    }),
}));
