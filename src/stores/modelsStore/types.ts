import type {
  DownloadProgress,
  HFSearchResult,
  InstalledModel,
  ModelPresetEgress,
  TokenHint,
  UpdateStatus,
} from "@bonobo/shared-schemas";

// ---------------------------------------------------------------------------
// Per-slice interfaces — composed into the public `ModelsStore` below. Every
// slice is a `StateCreator<ModelsStore, [], [], XxxSlice>` so cross-slice
// calls through `get()` remain fully typed.
// ---------------------------------------------------------------------------

export type SearchSort = "trendingScore" | "downloads" | "likes" | "lastModified";

export interface SearchSlice {
  searchQuery: string;
  searchSort: SearchSort;
  searchResults: HFSearchResult[];
  searchLoading: boolean;
  /**
   * HF search failure, surfaced as a banner at the top of the Models panel.
   * Cleared on dismiss or on the next successful search. Shape-drift failures
   * still go to `shapeDriftError`; auth-hint failures still open the token
   * prompt — this channel only catches generic network / http errors.
   */
  searchError: { message: string; sort: SearchSort } | null;
  clearSearchError: () => void;
  setSearchQuery: (q: string) => void;
  setSearchSort: (s: SearchSort) => void;
  runSearch: () => Promise<void>;
}

export interface InstalledSlice {
  installed: InstalledModel[];
  installedLoading: boolean;
  loadInstalled: () => Promise<void>;
  removeInstalled: (repoId: string, filename: string) => Promise<void>;
}

export interface UpdatesSlice {
  updates: UpdateStatus[];
  lastUpdateCheckAt: number | null;
  loadUpdatesCached: () => Promise<void>;
  runUpdateCheck: (force?: boolean) => Promise<void>;
}

export interface DownloadsSlice {
  activeDownloads: Map<string, DownloadProgress>;
  startDownload: (input: {
    repoId: string;
    filename: string;
    includeMmproj?: boolean;
  }) => Promise<string | null>;
  cancelDownload: (bundleId: string) => Promise<void>;
}

export interface TokenPromptSlice {
  tokenPromptOpen: boolean;
  tokenPromptReason: TokenHint | null;
  openTokenPrompt: (reason: TokenHint) => void;
  closeTokenPrompt: () => void;
}

export interface RescanSlice {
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
}

export interface MmprojSlice {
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
}

export interface ShapeDriftSlice {
  // Backend-emits-a-shape-we-didn't-expect — surfaced via `PortalError`
  // thrown out of any of the apiXXX calls. Set from every catch block in
  // this store; read by `<ShapeDriftBanner>` at the top of the Models panel.
  // Dismiss-only — the banner explicitly DOES NOT auto-clear, since the
  // drift is a developer-facing warning and silent retry would mask the
  // underlying contract violation.
  shapeDriftError: { endpoint: string; detail: string } | null;
  clearShapeDriftError: () => void;
}

export interface DetailSlice {
  // Detail window — when non-null, `<ModelDetailWindow>` is mounted and shows
  // the in-depth view for this repo. One window at a time by design.
  detailRepoId: string | null;
  openModelDetail: (repoId: string) => void;
  closeModelDetail: () => void;
}

export interface PresetsSlice {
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

export type ModelsStore = SearchSlice &
  InstalledSlice &
  UpdatesSlice &
  DownloadsSlice &
  TokenPromptSlice &
  RescanSlice &
  MmprojSlice &
  ShapeDriftSlice &
  DetailSlice &
  PresetsSlice;
