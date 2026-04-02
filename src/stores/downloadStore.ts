import { create } from "zustand";
import type { DownloadItem } from "../types/downloads.js";

export interface DownloadStore {
  downloads: Map<string, DownloadItem>;
  addDownload: (item: DownloadItem) => void;
  updateDownload: (id: string, update: Partial<DownloadItem>) => void;
  removeDownload: (id: string) => void;
  clearDownloads: () => void;
}

export const useDownloadStore = create<DownloadStore>()(
  (set) => ({
    downloads: new Map(),
    addDownload: (item) =>
      set((state) => {
        const next = new Map(state.downloads);
        next.set(item.id, item);
        return { downloads: next };
      }),
    updateDownload: (id, update) =>
      set((state) => {
        const existing = state.downloads.get(id);
        if (!existing) return state;
        const next = new Map(state.downloads);
        next.set(id, { ...existing, ...update });
        return { downloads: next };
      }),
    removeDownload: (id) =>
      set((state) => {
        const next = new Map(state.downloads);
        next.delete(id);
        return { downloads: next };
      }),
    clearDownloads: () => set({ downloads: new Map() }),
  })
);
