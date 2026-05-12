/**
 * Lazy-loaded conversation message bodies. Pin predicate keeps active /
 * floating / streaming bodies resident; LRU(3) evicts the rest.
 * See docs/roadmaps/2026-05-12-memory-leak-cleanup.md (Phase D2).
 */

import type { ChatMessage } from "../types/chat.js";
import { storageService } from "./storageService.js";

const LRU_CAPACITY = 3;

const bodies = new Map<string, ChatMessage[]>();
const inflight = new Map<string, Promise<ChatMessage[]>>();
/** Recency list — head is most recently used. Used for LRU eviction. */
const lru: string[] = [];

/** Zero-arity by design — subscribers pull the latest body via `getBody`
 *  in their getSnapshot. Keeps the listener signature compatible with
 *  `useSyncExternalStore`'s notify callback. */
type BodyListener = () => void;
const listeners = new Map<string, Set<BodyListener>>();

/** Pin predicate. Must be wired from the caller side (via setPinChecker) to
 *  avoid a circular module dep between this module and uiStore/conversationStore. */
let pinChecker: (convId: string) => boolean = () => false;
export function setPinChecker(fn: (convId: string) => boolean): void {
  pinChecker = fn;
}

function bump(convId: string): void {
  const idx = lru.indexOf(convId);
  if (idx >= 0) lru.splice(idx, 1);
  lru.unshift(convId);
}

function notify(convId: string): void {
  const set = listeners.get(convId);
  if (!set) return;
  for (const fn of set) fn();
}

/** Synchronous read. Returns undefined if not cached. */
export function getBody(convId: string): ChatMessage[] | undefined {
  return bodies.get(convId);
}

/** Async load — returns from cache if present, else Dexie. De-dupes parallel
 *  requests for the same convId. */
export async function loadBody(convId: string): Promise<ChatMessage[]> {
  const cached = bodies.get(convId);
  if (cached) {
    bump(convId);
    return cached;
  }
  const pending = inflight.get(convId);
  if (pending) return pending;

  const p = (async () => {
    try {
      const msgs = await storageService.getMessages(convId);
      bodies.set(convId, msgs);
      bump(convId);
      notify(convId);
      enforceLru();
      return msgs;
    } finally {
      inflight.delete(convId);
    }
  })();
  inflight.set(convId, p);
  return p;
}

/** Insert a body directly into the cache (used when a brand-new empty
 *  conversation is created — no Dexie roundtrip needed). */
export function seedBody(convId: string, messages: ChatMessage[]): void {
  bodies.set(convId, messages);
  bump(convId);
  notify(convId);
  enforceLru();
}

/** Mutate a cached body in place by applying `fn` to the current array.
 *  No-ops if the body isn't cached — callers should ensure pinning first.
 *  Returns true if the mutation was applied. */
export function mutateBody(convId: string, fn: (msgs: ChatMessage[]) => ChatMessage[]): boolean {
  const cur = bodies.get(convId);
  if (!cur) return false;
  const next = fn(cur);
  bodies.set(convId, next);
  bump(convId);
  notify(convId);
  return true;
}

/** Drop a body unconditionally (used on conversation delete). */
export function dropBody(convId: string): void {
  bodies.delete(convId);
  inflight.delete(convId);
  listeners.delete(convId);
  const idx = lru.indexOf(convId);
  if (idx >= 0) lru.splice(idx, 1);
}

/** Drop every body (used by clearAllConversations). */
export function dropAllBodies(): void {
  bodies.clear();
  inflight.clear();
  lru.length = 0;
}

/** Enforce LRU capacity, respecting pinned conversations. */
export function enforceLru(): void {
  let unpinnedCount = 0;
  for (let i = 0; i < lru.length; i++) {
    if (!pinChecker(lru[i])) unpinnedCount++;
  }
  if (unpinnedCount <= LRU_CAPACITY) return;
  // Walk from oldest (tail) and evict unpinned bodies until under cap.
  for (let i = lru.length - 1; i >= 0 && unpinnedCount > LRU_CAPACITY; i--) {
    const id = lru[i];
    if (pinChecker(id)) continue;
    bodies.delete(id);
    lru.splice(i, 1);
    unpinnedCount--;
  }
}

/** Subscribe to body mutations for `convId`. Returns an unsubscribe fn. */
export function subscribeBody(convId: string, fn: BodyListener): () => void {
  let set = listeners.get(convId);
  if (!set) {
    set = new Set();
    listeners.set(convId, set);
  }
  set.add(fn);
  return () => {
    const s = listeners.get(convId);
    if (!s) return;
    s.delete(fn);
    if (s.size === 0) listeners.delete(convId);
  };
}

/** Test-only: reset all state. */
export function __resetBodiesForTests(): void {
  bodies.clear();
  inflight.clear();
  lru.length = 0;
  listeners.clear();
  pinChecker = () => false;
}

/** Test-only: introspect cache state. */
export function __getCacheSnapshot(): { bodies: string[]; lru: string[] } {
  return { bodies: Array.from(bodies.keys()), lru: [...lru] };
}
