// ---------------------------------------------------------------------------
// ViewportYStore — a tiny pub/sub for the terminal's current viewportY.
//
// Decouples scroll updates from React's render cycle. The hook pushes
// `term.buffer.active.viewportY` into the store on every onScroll/onLineFeed;
// the BlockOverlayLayer subscribes imperatively (one DOM transform write per
// notification) instead of going through `useState` → reconciliation → inline
// `style.top` writes on every child.
//
// React's `useSyncExternalStore` is intentionally NOT used as the bridge: it
// would still queue a React render per change. We only need an imperative
// callback to write `transform: translateY(...)` to a single wrapper element.
// ---------------------------------------------------------------------------

export class ViewportYStore {
  private value = 0;
  private readonly listeners = new Set<(v: number) => void>();

  get(): number {
    return this.value;
  }

  set(v: number): void {
    if (v === this.value) return;
    this.value = v;
    for (const cb of this.listeners) cb(v);
  }

  subscribe(cb: (v: number) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }
}
