import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ResetMode = "seed" | "fitAll";

export interface CameraSnapshot {
  pos: { x: number; y: number; z: number };
  lookAt: { x: number; y: number; z: number };
}

export interface MemoryGraphState {
  /** Conversation the snapshot/selection belong to. Switching conversations
   *  invalidates everything since the seed node and graph differ. */
  conversationId: string | null;
  selectedNodeId: string | null;
  /** Snapshot of the selected node's label, kept so the controls bar can
   *  render "Centered on: <label>" on remount before `graphData.nodes`
   *  has been re-fetched (otherwise it briefly shows "Free view"). */
  selectedNodeLabel: string | null;
  cameraSnapshot: CameraSnapshot | null;
  /** Mode the next Reset tap will execute. Toggles seed ↔ fitAll on each tap. */
  nextResetMode: ResetMode;
  /** True once the auto-focus-on-seed has fired for the current conversation. */
  hasAutoFocused: boolean;

  setSelection: (id: string | null, label: string | null) => void;
  setCameraSnapshot: (snap: CameraSnapshot | null) => void;
  setNextResetMode: (mode: ResetMode) => void;
  markAutoFocused: () => void;
  /** No-op when the id matches the stored one; otherwise wipes per-conv state. */
  syncConversation: (conversationId: string | null) => void;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isVec3(v: unknown): v is { x: number; y: number; z: number } {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return isFiniteNum(o.x) && isFiniteNum(o.y) && isFiniteNum(o.z);
}

function isSnapshot(v: unknown): v is CameraSnapshot {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return isVec3(o.pos) && isVec3(o.lookAt);
}

export const useMemoryGraphStore = create<MemoryGraphState>()(
  persist(
    (set) => ({
      conversationId: null,
      selectedNodeId: null,
      selectedNodeLabel: null,
      cameraSnapshot: null,
      nextResetMode: "fitAll",
      hasAutoFocused: false,

      setSelection: (id, label) => set({ selectedNodeId: id, selectedNodeLabel: label }),
      setCameraSnapshot: (snap) => set({ cameraSnapshot: snap }),
      setNextResetMode: (mode) => set({ nextResetMode: mode }),
      markAutoFocused: () => set({ hasAutoFocused: true }),
      syncConversation: (conversationId) =>
        set((s) =>
          s.conversationId === conversationId
            ? s
            : {
                conversationId,
                selectedNodeId: null,
                selectedNodeLabel: null,
                cameraSnapshot: null,
                nextResetMode: "fitAll",
                hasAutoFocused: false,
              },
        ),
    }),
    {
      name: "bonobo.memory-graph.v1",
      // `hasAutoFocused` is intentionally NOT persisted — on reload, the
      // restore-poll effect re-applies the snapshot (if any) and the engine
      // -stop handler then short-circuits via `initialSnapshotRef`. If the
      // snapshot was cleared (e.g. conv switch before reload), auto-focus
      // should fire fresh for the new conversation.
      partialize: (state) => ({
        conversationId: state.conversationId,
        selectedNodeId: state.selectedNodeId,
        selectedNodeLabel: state.selectedNodeLabel,
        cameraSnapshot: state.cameraSnapshot,
        nextResetMode: state.nextResetMode,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        if (state.cameraSnapshot && !isSnapshot(state.cameraSnapshot)) {
          state.cameraSnapshot = null;
        }
        if (state.nextResetMode !== "seed" && state.nextResetMode !== "fitAll") {
          state.nextResetMode = "fitAll";
        }
        if (state.selectedNodeId != null && typeof state.selectedNodeId !== "string") {
          state.selectedNodeId = null;
          state.selectedNodeLabel = null;
        }
        if (state.selectedNodeLabel != null && typeof state.selectedNodeLabel !== "string") {
          state.selectedNodeLabel = null;
        }
        if (
          state.conversationId != null &&
          (typeof state.conversationId !== "string" || state.conversationId.length === 0)
        ) {
          state.conversationId = null;
          state.cameraSnapshot = null;
          state.selectedNodeId = null;
          state.selectedNodeLabel = null;
        }
      },
    },
  ),
);
