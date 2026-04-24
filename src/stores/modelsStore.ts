import { create } from "zustand";
import type {
  DownloadProgress,
  HFSearchResult,
  InstalledModel,
  TokenHint,
  UpdateStatus,
} from "@bonobo/shared-schemas";
import {
  apiCancelDownload,
  apiCheckUpdates,
  apiDeleteInstalled,
  apiGetRepo,
  apiGetUpdates,
  apiListInstalled,
  apiScanDir,
  apiSearch,
  apiStreamProgress,
  apiStartDownload,
  PortalError,
} from "../services/modelPortalApi.js";

// ---------------------------------------------------------------------------
// mmproj companion detection. The backend's POST /api/models/download
// response carries only a boolean `mmprojPrompt` flag — when it's true we
// still need the companion's filename + size to render the confirmation
// modal, so we call /repo and run the same heuristic the backend uses
// (`mmproj` substring on a `.gguf` sibling). Kept in sync with
// server/src/services/modelPortal.ts::detectMmprojSibling.
// ---------------------------------------------------------------------------
function findMmprojSibling(
  siblings: { rfilename: string; size?: number }[],
): { rfilename: string; size: number } | null {
  const hit = siblings.find(
    (s) => /mmproj/i.test(s.rfilename) && s.rfilename.endsWith(".gguf"),
  );
  return hit ? { rfilename: hit.rfilename, size: hit.size ?? 0 } : null;
}

// ---------------------------------------------------------------------------
// Module-scoped SSE controllers — not part of React/Zustand state to avoid
// serialization issues with AbortController.
// ---------------------------------------------------------------------------
const sseCtrls = new Map<string, AbortController>();

// ---------------------------------------------------------------------------
// PortalError → store-side reaction. Every action's catch block routes the
// error here so we have a single place that decides: (a) is this a shape
// drift? surface the banner; (b) does it carry a tokenHint? open the prompt.
// Legacy plain Error values fall through with the tokenHint-compat read kept
// intact so the migration doesn't regress any flow.
// ---------------------------------------------------------------------------
type PortalErrorSink = {
  openTokenPrompt: (reason: TokenHint) => void;
  setShapeDrift: (detail: { endpoint: string; detail: string }) => void;
};

function routePortalError(err: unknown, sink: PortalErrorSink): void {
  if (err instanceof PortalError) {
    if (err.kind === "shape-drift") {
      sink.setShapeDrift({ endpoint: err.endpoint, detail: err.detail });
      return;
    }
    if (err.tokenHint) {
      sink.openTokenPrompt(err.tokenHint);
      return;
    }
    // http-error / network / unknown — intentionally silent; each caller
    // already console.error's before reaching here.
    return;
  }
  // Legacy compat: plain Error with `.tokenHint` attached (pre-PortalError
  // call sites). Preserves existing behaviour until those sites are gone.
  const hint = (err as { tokenHint?: TokenHint }).tokenHint;
  if (hint) sink.openTokenPrompt(hint);
}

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

  // mmproj companion prompt (fires when backend detects a vision sibling on
  // the first download attempt for a vision model and no includeMmproj flag
  // was sent). The UI surfaces a confirmation modal; resolving re-issues the
  // download with an explicit choice, and dismissing clears state.
  pendingMmprojPrompt: {
    repoId: string;
    filename: string;
    mmprojFilename: string;
    mmprojSize: number;
  } | null;
  resolveMmprojPrompt: (include: boolean) => Promise<void>;
  dismissMmprojPrompt: () => void;

  // Backend-emits-a-shape-we-didn't-expect — surfaced via `PortalError`
  // thrown out of any of the apiXXX calls above. Set from every catch block
  // in this store; read by `<ShapeDriftBanner>` at the top of the Models
  // panel. Dismiss-only — the banner explicitly DOES NOT auto-clear, since
  // the drift is a developer-facing warning and silent retry would mask the
  // underlying contract violation.
  shapeDriftError: { endpoint: string; detail: string } | null;
  clearShapeDriftError: () => void;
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
      set({ searchResults: data });
    } catch (err) {
      console.error("[modelsStore] search error:", err);
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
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
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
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
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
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
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
    }
  },

  runUpdateCheck: async (force = false) => {
    try {
      const { data, tokenHint } = await apiCheckUpdates(force);
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ updates: data, lastUpdateCheckAt: Date.now() });
    } catch (err) {
      console.error("[modelsStore] runUpdateCheck error:", err);
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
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

      // Vision companion prompt: the backend detected an mmproj sibling and
      // the caller didn't pass an explicit includeMmproj. Cancel the bundle
      // we just got back (it has the primary file enqueued, but we don't
      // want to proceed until the user confirms both-vs-primary-only),
      // surface the confirmation modal, and bail. The modal will re-issue
      // the download via resolveMmprojPrompt, which passes includeMmproj
      // and receives a normal bundleId on the second round.
      if (data.mmprojPrompt) {
        try {
          await apiCancelDownload(bundleId);
        } catch (cancelErr) {
          // Non-fatal — the backend tolerates stale bundles. This cancel
          // just avoids letting the primary download run in the background
          // while the user is deciding.
          console.debug("[modelsStore] mmproj-prompt cancel error:", cancelErr);
        }
        try {
          const { data: repo } = await apiGetRepo(repoId);
          const mmproj = findMmprojSibling(repo.siblings);
          if (mmproj) {
            set({
              pendingMmprojPrompt: {
                repoId,
                filename,
                mmprojFilename: mmproj.rfilename,
                mmprojSize: mmproj.size,
              },
            });
            return null;
          }
          // We couldn't resolve the sibling's metadata. Degrade to a
          // skip-companion download so the user isn't stranded.
          console.warn(
            "[modelsStore] mmprojPrompt=true but no mmproj sibling found; proceeding without companion",
          );
          return await get().startDownload({ repoId, filename, includeMmproj: false });
        } catch (repoErr) {
          console.error("[modelsStore] mmproj-prompt repo lookup failed:", repoErr);
          return await get().startDownload({ repoId, filename, includeMmproj: false });
        }
      }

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
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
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
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
    } finally {
      set({ scanningOrphans: false });
    }
  },

  clearOrphans: () => set({ orphans: [], lastScanAdopted: null }),

  // -------------------------------------------------------------------------
  // mmproj companion prompt
  // -------------------------------------------------------------------------
  pendingMmprojPrompt: null,

  resolveMmprojPrompt: async (include) => {
    const prompt = get().pendingMmprojPrompt;
    if (!prompt) return;
    // Clear first so the modal closes immediately; the re-issued download
    // is tracked via activeDownloads like any other.
    set({ pendingMmprojPrompt: null });
    try {
      await get().startDownload({
        repoId: prompt.repoId,
        filename: prompt.filename,
        includeMmproj: include,
      });
    } catch (err) {
      console.error("[modelsStore] resolveMmprojPrompt error:", err);
    }
  },

  dismissMmprojPrompt: () => set({ pendingMmprojPrompt: null }),

  // -------------------------------------------------------------------------
  // Schema-drift surface — set by `routePortalError` when any apiXXX call
  // throws `PortalError{kind:"shape-drift"}`. Cleared only when the user
  // dismisses the `<ShapeDriftBanner>`. Left persistent on purpose: drift is
  // a developer-facing signal that the server and frontend schemas are out
  // of sync; silently retrying is the bug this roadmap exists to prevent.
  // -------------------------------------------------------------------------
  shapeDriftError: null,
  clearShapeDriftError: () => set({ shapeDriftError: null }),
}));
