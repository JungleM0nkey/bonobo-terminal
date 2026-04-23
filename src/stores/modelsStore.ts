import { create } from "zustand";
import type { DownloadProgress, HFSearchResult, InstalledModel, TokenHint, UpdateStatus } from "../types/modelPortal.js";
import {
  apiCancelDownload,
  apiCheckUpdates,
  apiDeleteInstalled,
  apiGetUpdates,
  apiListInstalled,
  apiScanDir,
  apiSearch,
  apiStreamProgress,
  apiStartDownload,
} from "../services/modelPortalApi.js";

// ---------------------------------------------------------------------------
// Module-scoped SSE controllers — not part of React/Zustand state to avoid
// serialization issues with AbortController.
// ---------------------------------------------------------------------------
const sseCtrls = new Map<string, AbortController>();

// ---------------------------------------------------------------------------
// Store interface
// ---------------------------------------------------------------------------

export interface ModelsStore {
  // Search
  searchQuery: string;
  searchSort: "downloads" | "likes" | "lastModified";
  searchResults: HFSearchResult[];
  searchLoading: boolean;
  setSearchQuery: (q: string) => void;
  setSearchSort: (s: ModelsStore["searchSort"]) => void;
  runSearch: () => Promise<void>;

  // Installed
  installed: InstalledModel[];
  installedLoading: boolean;
  loadInstalled: () => Promise<void>;
  removeInstalled: (repoId: string, filename: string) => Promise<void>;

  // Updates
  updates: UpdateStatus[];
  lastUpdateCheckAt: number | null;
  loadUpdatesCached: () => Promise<void>;
  runUpdateCheck: (force?: boolean) => Promise<void>;

  // Downloads
  activeDownloads: Map<string, DownloadProgress>;
  startDownload: (input: {
    repoId: string;
    filename: string;
    includeMmproj?: boolean;
  }) => Promise<string | null>;
  cancelDownload: (bundleId: string) => Promise<void>;

  // Token prompt
  tokenPromptOpen: boolean;
  tokenPromptReason: TokenHint | null;
  openTokenPrompt: (reason: TokenHint) => void;
  closeTokenPrompt: () => void;

  // Orphan files (on-disk GGUFs not indexed in installed_models)
  orphans: string[];
  scanningOrphans: boolean;
  lastScanAdopted: number | null;
  scanOrphans: () => Promise<void>;
  clearOrphans: () => void;
}

// ---------------------------------------------------------------------------
// Store implementation
// ---------------------------------------------------------------------------

export const useModelsStore = create<ModelsStore>()((set, get) => ({
  // -------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------
  searchQuery: "",
  searchSort: "downloads",
  searchResults: [],
  searchLoading: false,

  setSearchQuery: (q) => set({ searchQuery: q }),
  setSearchSort: (s) => set({ searchSort: s }),

  runSearch: async () => {
    const { searchQuery, searchSort } = get();
    set({ searchLoading: true });
    try {
      const { data, tokenHint } = await apiSearch({
        q: searchQuery || undefined,
        sort: searchSort,
        limit: 20,
      });
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ searchResults: data.results ?? [] });
    } catch (err) {
      console.error("[modelsStore] search error:", err);
      // Surface token hint from the thrown error if present
      const hint = (err as { tokenHint?: TokenHint }).tokenHint;
      if (hint) get().openTokenPrompt(hint);
    } finally {
      set({ searchLoading: false });
    }
  },

  // -------------------------------------------------------------------------
  // Installed
  // -------------------------------------------------------------------------
  installed: [],
  installedLoading: false,

  loadInstalled: async () => {
    set({ installedLoading: true });
    try {
      const { data, tokenHint } = await apiListInstalled();
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ installed: data });
    } catch (err) {
      console.error("[modelsStore] loadInstalled error:", err);
      const hint = (err as { tokenHint?: TokenHint }).tokenHint;
      if (hint) get().openTokenPrompt(hint);
    } finally {
      set({ installedLoading: false });
    }
  },

  removeInstalled: async (repoId, filename) => {
    try {
      const { tokenHint } = await apiDeleteInstalled(repoId, filename);
      if (tokenHint) get().openTokenPrompt(tokenHint);
      // Optimistically remove from state
      set((s) => ({
        installed: s.installed.filter(
          (m) => !(m.repoId === repoId && m.filename === filename)
        ),
      }));
    } catch (err) {
      console.error("[modelsStore] removeInstalled error:", err);
      const hint = (err as { tokenHint?: TokenHint }).tokenHint;
      if (hint) get().openTokenPrompt(hint);
    }
  },

  // -------------------------------------------------------------------------
  // Updates
  // -------------------------------------------------------------------------
  updates: [],
  lastUpdateCheckAt: null,

  loadUpdatesCached: async () => {
    try {
      const { data, tokenHint } = await apiGetUpdates();
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ updates: data });
    } catch (err) {
      console.error("[modelsStore] loadUpdatesCached error:", err);
      const hint = (err as { tokenHint?: TokenHint }).tokenHint;
      if (hint) get().openTokenPrompt(hint);
    }
  },

  runUpdateCheck: async (force = false) => {
    try {
      const { data, tokenHint } = await apiCheckUpdates(force);
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ updates: data, lastUpdateCheckAt: Date.now() });
    } catch (err) {
      console.error("[modelsStore] runUpdateCheck error:", err);
      const hint = (err as { tokenHint?: TokenHint }).tokenHint;
      if (hint) get().openTokenPrompt(hint);
    }
  },

  // -------------------------------------------------------------------------
  // Downloads
  // -------------------------------------------------------------------------
  activeDownloads: new Map(),

  startDownload: async ({ repoId, filename, includeMmproj }) => {
    try {
      const { data, tokenHint } = await apiStartDownload({ repoId, filename, includeMmproj });
      if (tokenHint) {
        get().openTokenPrompt(tokenHint);
        return null;
      }

      const { bundleId } = data;

      // Seed an initial entry in the map so the UI can show it immediately
      const initial: DownloadProgress = {
        bundleId,
        downloadId: "",
        filename,
        downloaded: 0,
        total: 0,
        speed: 0,
        percent: 0,
        status: "downloading",
      };
      set((s) => {
        const next = new Map(s.activeDownloads);
        next.set(bundleId, initial);
        return { activeDownloads: next };
      });

      // Open SSE stream. The onCleanup hook below is the single source of
      // truth for removing the sseCtrls entry — onComplete/onError no longer
      // do it themselves (keeps the cleanup surface in one place and guarantees
      // entries don't leak if the fetch aborts before any SSE frame arrives).
      const ctrl = apiStreamProgress(bundleId, {
        onProgress: (progress) => {
          set((s) => {
            const next = new Map(s.activeDownloads);
            next.set(bundleId, progress);
            return { activeDownloads: next };
          });
        },
        onVerifying: (progress) => {
          set((s) => {
            const next = new Map(s.activeDownloads);
            next.set(bundleId, progress);
            return { activeDownloads: next };
          });
        },
        onComplete: (progress) => {
          set((s) => {
            const next = new Map(s.activeDownloads);
            next.set(bundleId, progress);
            return { activeDownloads: next };
          });
          // Refresh installed list after a short tick so the DB write completes
          setTimeout(() => {
            void get().loadInstalled();
            // Remove completed entry after giving the UI a moment to show 100%
            setTimeout(() => {
              set((s) => {
                const next = new Map(s.activeDownloads);
                next.delete(bundleId);
                return { activeDownloads: next };
              });
            }, 2000);
          }, 500);
        },
        onError: (error, progress) => {
          set((s) => {
            const next = new Map(s.activeDownloads);
            const existing = next.get(bundleId) ?? initial;
            next.set(bundleId, { ...existing, ...progress, status: "error", error });
            return { activeDownloads: next };
          });
        },
        onCleanup: () => {
          sseCtrls.delete(bundleId);
        },
      });

      sseCtrls.set(bundleId, ctrl);
      return bundleId;
    } catch (err) {
      console.error("[modelsStore] startDownload error:", err);
      const hint = (err as { tokenHint?: TokenHint }).tokenHint;
      if (hint) get().openTokenPrompt(hint);
      return null;
    }
  },

  cancelDownload: async (bundleId) => {
    // Abort the SSE stream first
    const ctrl = sseCtrls.get(bundleId);
    if (ctrl) {
      ctrl.abort();
      sseCtrls.delete(bundleId);
    }
    try {
      await apiCancelDownload(bundleId);
    } catch (err) {
      console.error("[modelsStore] cancelDownload error:", err);
    }
    set((s) => {
      const next = new Map(s.activeDownloads);
      next.delete(bundleId);
      return { activeDownloads: next };
    });
  },

  // -------------------------------------------------------------------------
  // Token prompt
  // -------------------------------------------------------------------------
  tokenPromptOpen: false,
  tokenPromptReason: null,

  openTokenPrompt: (reason) => set({ tokenPromptOpen: true, tokenPromptReason: reason }),
  closeTokenPrompt: () => set({ tokenPromptOpen: false, tokenPromptReason: null }),

  // -------------------------------------------------------------------------
  // Orphan files
  // -------------------------------------------------------------------------
  orphans: [],
  scanningOrphans: false,
  lastScanAdopted: null,

  scanOrphans: async () => {
    set({ scanningOrphans: true });
    try {
      const { data, tokenHint } = await apiScanDir();
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ orphans: data.orphans ?? [], lastScanAdopted: data.adopted ?? 0 });
      // If the scan adopted any files, the installed list is stale
      if ((data.adopted ?? 0) > 0) {
        void get().loadInstalled();
      }
    } catch (err) {
      console.error("[modelsStore] scanOrphans error:", err);
      const hint = (err as { tokenHint?: TokenHint }).tokenHint;
      if (hint) get().openTokenPrompt(hint);
    } finally {
      set({ scanningOrphans: false });
    }
  },

  clearOrphans: () => set({ orphans: [], lastScanAdopted: null }),
}));
