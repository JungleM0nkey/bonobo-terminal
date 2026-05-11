// Monotonic id for `runSearch`. The boot-time trending fetch and a fast user
// keystroke can overlap (250ms debounce + HF latency); without an ordering
// guard the slower response can overwrite the newer one and the visible list
// "fails to filter". We tag each invocation and ignore any reply whose id is
// no longer the latest.

let searchRequestId = 0;

export function nextSearchId(): { id: number; isLatest: () => boolean } {
  const id = ++searchRequestId;
  return { id, isLatest: () => id === searchRequestId };
}
