import { create } from "zustand";
import {
  ModelPresetListSchema,
  type DownloadProgress,
  type HFSearchResult,
  type InstalledModel,
  type ModelPresetEgress,
  type TokenHint,
  type UpdateStatus,
} from "@bonobo/shared-schemas";
import {
  apiCancelDownload,
  apiCheckUpdates,
  apiDeleteInstalled,
  apiGetRepoTree,
  apiGetUpdates,
  apiListInstalled,
  apiScanDir,
  apiSearch,
  apiStreamProgress,
  apiStartDownload,
  PortalError,
} from "../services/modelPortalApi.js";
import { fetchJsonValidated } from "../services/api.js";
import { useUIStore } from "./uiStore.js";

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
// In-flight presets-fetch dedup. AppLayout fires `loadPresets()` on every
// `presetChangedSeq` bump (and React StrictMode double-invokes effects in
// dev); without dedup the boot path can issue ~9 concurrent identical
// requests. Module-scoped so it survives store recreations and stays out of
// reactive state.
// ---------------------------------------------------------------------------
let inflightPresetsLoad: Promise<void> | null = null;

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
  searchSort: "trendingScore" | "downloads" | "likes" | "lastModified";
  searchResults: HFSearchResult[];
  searchLoading: boolean;
  /**
   * HF search failure, surfaced as a banner at the top of the Models panel.
   * Cleared on dismiss or on the next successful search. Shape-drift failures
   * still go to `shapeDriftError`; auth-hint failures still open the token
   * prompt — this channel only catches generic network / http errors.
   */
  searchError: { message: string; sort: ModelsStore["searchSort"] } | null;
  clearSearchError: () => void;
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

  // Manual rescan — the backend also reconciles automatically on boot and
  // via an fs.watch on MODELS_DIR, so this is now an escape hatch. `lastScan`
  // carries the counts from the most recent rescan so the UI can toast only
  // when something actually changed.
  scanning: boolean;
  lastScan: {
    adopted: number;
    autoRegistered: number;
    prunedPresets: number;
    residual: number;
  } | null;
  rescan: () => Promise<void>;
  clearLastScan: () => void;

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

  // Detail window — when non-null, `<ModelDetailWindow>` is mounted and shows
  // the in-depth view for this repo. One window at a time by design.
  detailRepoId: string | null;
  openModelDetail: (repoId: string) => void;
  closeModelDetail: () => void;

  // Local presets — fetched once at app boot from `/api/llama/presets` and
  // refreshed when `useUIStore.presetChangedSeq` bumps (auto-registration,
  // swap, deletion). Held here rather than in `useModelPanelState` so the
  // floating `<ModelDetailWindow>`, `useLocalPresets`, ChatInput's
  // `<ModelPicker>`, etc. can read them synchronously without each
  // duplicate-fetching its own copy. Includes remote presets — the
  // ingress shape is shared; consumers filter by `!p.remote` as needed.
  // `localPresetsLoaded` flips true after the first load resolves (regardless
  // of empty/error) so consumers can distinguish "still loading" from
  // "loaded, no presets".
  localPresets: ModelPresetEgress[];
  localPresetsLoaded: boolean;
  loadPresets: () => Promise<void>;
}

// ---------------------------------------------------------------------------
// Store implementation
// ---------------------------------------------------------------------------

export const useModelsStore = create<ModelsStore>()((set, get) => ({
  // -------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------
  searchQuery: "",
  searchSort: "trendingScore",
  searchResults: [],
  searchLoading: false,
  searchError: null,

  setSearchQuery: (q) => set({ searchQuery: q }),
  setSearchSort: (s) => set({ searchSort: s }),
  clearSearchError: () => set({ searchError: null }),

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
      set({ searchResults: data, searchError: null });
    } catch (err) {
      console.error("[modelsStore] search error:", err);
      // Auth-hint + shape-drift failures keep their existing surfaces
      // (token prompt / <ShapeDriftBanner>). Everything else — network
      // outage, HF 5xx, invalid sort — gets a visible banner instead of
      // silently falling back to a different sort.
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
      if (err instanceof PortalError) {
        if (err.kind !== "shape-drift" && !err.tokenHint) {
          set({ searchError: { message: err.detail, sort: searchSort } });
        }
      } else {
        set({ searchError: { message: String(err), sort: searchSort } });
      }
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
      // Server-side `deleteInstalled` also drops the auto-preset from
      // hf-presets.json, so refresh any surfaces that read /api/llama/presets
      // (ChatInput's ModelPicker, useLocalPresets consumers, etc.).
      useUIStore.getState().signalPresetChanged();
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
          // Use the tree endpoint, not repo-info: HF's repo-info doesn't
          // populate sibling sizes, which means the mmproj prompt would
          // always show "0 B". The tree endpoint returns real byte counts
          // (via `lfs.size` or `size`).
          const { data: tree } = await apiGetRepoTree(repoId);
          const mmproj = findMmprojSibling(
            tree.map((f) => ({ rfilename: f.rfilename, size: f.lfs?.size ?? f.size })),
          );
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
          // Refresh installed list after a short tick so the DB write completes.
          // Bump presetChangedSeq too — auto-registration on the server side
          // mints a new preset for fresh GGUFs, and useLocalPresets watches
          // that signal to re-fetch /api/llama/presets.
          setTimeout(() => {
            void get().loadInstalled();
            useUIStore.getState().signalPresetChanged();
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
  // Manual rescan
  // -------------------------------------------------------------------------
  scanning: false,
  lastScan: null,

  rescan: async () => {
    set({ scanning: true });
    try {
      const { data, tokenHint } = await apiScanDir();
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({
        lastScan: {
          adopted: data.adopted,
          autoRegistered: data.autoRegistered,
          prunedPresets: data.prunedPresets,
          residual: data.orphans.length,
        },
      });
      // Always refresh — between the last loadInstalled and this rescan the
      // watcher may have run a reconcile of its own, so even "no changes
      // from my rescan" can mean "state changed in the background".
      void get().loadInstalled();
    } catch (err) {
      console.error("[modelsStore] rescan error:", err);
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
    } finally {
      set({ scanning: false });
    }
  },

  clearLastScan: () => set({ lastScan: null }),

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

  detailRepoId: null,
  openModelDetail: (repoId) => set({ detailRepoId: repoId }),
  closeModelDetail: () => set({ detailRepoId: null }),

  // -------------------------------------------------------------------------
  // Local presets
  // -------------------------------------------------------------------------
  localPresets: [],
  localPresetsLoaded: false,

  loadPresets: async () => {
    // Concurrent callers (StrictMode double-fires, simultaneous
    // presetChangedSeq bumps, slashCommands cache misses) all share one
    // request. The promise is cleared when it settles, so the next bump
    // genuinely refetches.
    if (inflightPresetsLoad) return inflightPresetsLoad;
    inflightPresetsLoad = (async () => {
      try {
        const data = await fetchJsonValidated(
          "/api/llama/presets",
          ModelPresetListSchema,
        );
        // Always flip `loaded` — even on a null/empty response — so consumers
        // can tell "we tried and got nothing" from "still loading".
        set({ localPresets: data ?? [], localPresetsLoaded: true });
      } catch (err) {
        // Surface in devtools so schema drift / network outages don't
        // silently leave consumers staring at an empty preset list. Still
        // flip `loaded` so the UI doesn't spin forever.
        console.error("[modelsStore] loadPresets failed:", err);
        set({ localPresetsLoaded: true });
      } finally {
        inflightPresetsLoad = null;
      }
    })();
    return inflightPresetsLoad;
  },
}));
