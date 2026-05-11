import type { StateCreator } from "zustand";
import type { DownloadProgress } from "@bonobo/shared-schemas";
import {
  apiCancelDownload,
  apiGetRepoTree,
  apiStartDownload,
  apiStreamProgress,
} from "../../../services/modelPortalApi.js";
import { useUIStore } from "../../uiStore.js";
import { findMmprojSibling } from "../helpers/findMmprojSibling.js";
import { routePortalError } from "../helpers/routePortalError.js";
import { sseRegistry } from "../helpers/sseRegistry.js";
import type { DownloadsSlice, ModelsStore } from "../types.js";

export const createDownloadsSlice: StateCreator<
  ModelsStore,
  [],
  [],
  DownloadsSlice
> = (set, get) => ({
  activeDownloads: new Map(),

  startDownload: async ({ repoId, filename, includeMmproj }) => {
    try {
      const { data, tokenHint } = await apiStartDownload({
        repoId,
        filename,
        includeMmproj,
      });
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
          sseRegistry.del(bundleId);
        },
      });

      sseRegistry.register(bundleId, ctrl);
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
    sseRegistry.abort(bundleId);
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
});
