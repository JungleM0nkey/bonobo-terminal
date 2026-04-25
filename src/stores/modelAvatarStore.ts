import { create } from "zustand";
import { apiGetAuthor } from "../services/modelPortalApi.js";
import { storageService, type StoredAvatar } from "../services/storageService.js";

/** Survives reloads. Backend has its own 6h TTL — this layer just dedupes
 *  in-flight fetches across components and avoids re-paying the round-trip
 *  on every boot. */
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface AvatarEntry {
  url: string | null;
  type: "org" | "user" | "unknown";
  cachedAt: number;
}

interface ModelAvatarState {
  entries: Record<string, AvatarEntry>;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  /** Returns the cached URL synchronously if hot+fresh, else null. */
  peek: (author: string) => AvatarEntry | null;
  /** Resolve (cache or fetch). Multiple callers for the same author share one fetch. */
  resolve: (author: string) => Promise<AvatarEntry>;
  /** Fire-and-forget warm-up for the presets list. Skips already-fresh entries. */
  prefetch: (authors: Iterable<string>) => void;
}

const inflight = new Map<string, Promise<AvatarEntry>>();

function isFresh(e: AvatarEntry): boolean {
  return Date.now() - e.cachedAt < TTL_MS;
}

export const useModelAvatarStore = create<ModelAvatarState>((set, get) => ({
  entries: {},
  hydrated: false,

  async hydrate() {
    if (get().hydrated) return;
    try {
      // Drop anything past TTL before loading into memory.
      await storageService.pruneAvatarsOlderThan(Date.now() - TTL_MS);
      const rows = await storageService.listAvatars();
      const fromDb: Record<string, AvatarEntry> = {};
      for (const r of rows) {
        fromDb[r.author] = { url: r.avatarUrl, type: r.type, cachedAt: r.cachedAt };
      }
      // In-memory writes from any resolve() that raced with this read are
      // at least as fresh as the DB rows; preserve them by spreading
      // current state last.
      set((s) => ({ entries: { ...fromDb, ...s.entries }, hydrated: true }));
    } catch {
      set({ hydrated: true });
    }
  },

  peek(author) {
    const e = get().entries[author];
    return e && isFresh(e) ? e : null;
  },

  async resolve(author) {
    const cached = get().peek(author);
    if (cached) return cached;
    const existing = inflight.get(author);
    if (existing) return existing;

    const promise = apiGetAuthor(author)
      .then(({ data }): AvatarEntry => ({
        url: data.avatarUrl,
        type: data.type,
        cachedAt: Date.now(),
      }))
      .catch((): AvatarEntry => ({ url: null, type: "unknown", cachedAt: Date.now() }))
      .then((entry) => {
        set((s) => ({ entries: { ...s.entries, [author]: entry } }));
        const row: StoredAvatar = {
          author,
          avatarUrl: entry.url,
          type: entry.type,
          cachedAt: entry.cachedAt,
        };
        storageService.putAvatar(row).catch(() => { /* persistence is best-effort */ });
        inflight.delete(author);
        return entry;
      });

    inflight.set(author, promise);
    return promise;
  },

  prefetch(authors) {
    const seen = new Set<string>();
    for (const author of authors) {
      if (!author || seen.has(author)) continue;
      seen.add(author);
      const cached = get().peek(author);
      if (cached || inflight.has(author)) continue;
      void get().resolve(author);
    }
  },
}));

// Hydrate once on module load — the store is small and its consumers benefit
// from synchronous reads on first render.
if (typeof window !== "undefined") {
  void useModelAvatarStore.getState().hydrate();
}
