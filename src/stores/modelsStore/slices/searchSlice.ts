import type { StateCreator } from "zustand";
import { apiSearch, PortalError } from "../../../services/modelPortalApi.js";
import { routePortalError } from "../helpers/routePortalError.js";
import { nextSearchId } from "../helpers/searchRequestId.js";
import type { ModelsStore, SearchSlice } from "../types.js";

export const createSearchSlice: StateCreator<ModelsStore, [], [], SearchSlice> = (
  set,
  get,
) => ({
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
    const { isLatest } = nextSearchId();
    set({ searchLoading: true });
    try {
      const { data, tokenHint } = await apiSearch({
        q: searchQuery || undefined,
        sort: searchSort,
        limit: 20,
      });
      if (!isLatest()) return;
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ searchResults: data, searchError: null });
    } catch (err) {
      if (!isLatest()) return;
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
      if (isLatest()) set({ searchLoading: false });
    }
  },
});
