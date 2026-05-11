# modelsStore slice refactor

**Status:** approved 2026-05-11
**Type:** internal refactor (no behaviour change, no public-API change)

## Problem

`src/stores/modelsStore.ts` has grown to 627 lines covering 10 unrelated domains. The
single-file shape makes it harder to navigate, harder to reason about cross-slice
calls, and easy to drop new responsibilities into without anywhere obvious for them
to go. The `startDownload` action alone is ~140 lines and mixes mmproj branch-logic,
SSE wiring, completion-side-effects, and error routing.

No existing tests for the store, ~30 consumer files importing `useModelsStore`.

## Goal

Decompose the store into one slice per domain, behind the same public hook, with
zero consumer-side churn and zero behaviour change.

## Approach: Zustand slice pattern

Each domain becomes a `StateCreator<ModelsStore, [], [], XxxSlice>` slice. The
public hook composes them with a single `create<ModelsStore>()((...a) => ({
...createSearchSlice(...a), ... }))`. Cross-slice calls keep working through the
shared `get()`/`set()` because every slice is typed over the full `ModelsStore`.

## File layout

```
src/stores/modelsStore.ts                  # 1-line re-export shim
src/stores/modelsStore/
  index.ts                                  # composes slices, exports useModelsStore
  types.ts                                  # ModelsStore + per-slice interfaces
  helpers/
    routePortalError.ts                     # PortalError → {openTokenPrompt,setShapeDrift} sink
    findMmprojSibling.ts                    # mmproj heuristic
    sseRegistry.ts                          # module-scoped sseCtrls Map
    presetsInflight.ts                      # in-flight dedup wrapper
    searchRequestId.ts                      # monotonic search id
  slices/
    searchSlice.ts
    installedSlice.ts
    updatesSlice.ts
    downloadsSlice.ts
    tokenPromptSlice.ts
    rescanSlice.ts
    mmprojSlice.ts
    shapeDriftSlice.ts
    detailSlice.ts
    presetsSlice.ts
```

## Public API

`src/stores/modelsStore.ts` keeps its current path and re-exports everything from
`./modelsStore/index.js`. Every existing
`import { useModelsStore } from ".../stores/modelsStore.js"` keeps resolving the
same names with the same types. No consumer edit required.

## Cross-slice calls (preserved verbatim)

| Slice action | Calls through `get()` |
|---|---|
| `searchSlice.runSearch` | `openTokenPrompt`, sets `shapeDriftError`, `searchError` |
| `installedSlice.removeInstalled` | `openTokenPrompt`, sets `shapeDriftError`, `useUIStore.signalPresetChanged` |
| `downloadsSlice.startDownload` | `openTokenPrompt`, sets `shapeDriftError`, recursively `startDownload`, `loadInstalled`, `useUIStore.signalPresetChanged` |
| `rescanSlice.rescan` | `openTokenPrompt`, sets `shapeDriftError`, `loadInstalled` |
| `mmprojSlice.resolveMmprojPrompt` | `startDownload` |

Every consumer of `routePortalError` continues to pass
`{ openTokenPrompt: get().openTokenPrompt, setShapeDrift: (d) => set({ shapeDriftError: d }) }`.

## Helpers

- **`routePortalError(err, sink)`** — moved as-is.
- **`findMmprojSibling(siblings)`** — moved as-is.
- **`sseRegistry`** — exports `register(bundleId, ctrl)`, `abort(bundleId)`,
  `del(bundleId)` over a module-private `Map<string, AbortController>`.
- **`presetsInflight`** — exports `dedup(fn: () => Promise<void>): Promise<void>`
  that wraps the existing in-flight-promise pattern.
- **`searchRequestId`** — exports `next()` returning `{ id, isLatest: () => boolean }`.

All comments preserved verbatim — they capture race-fix rationale (search id, SSE
cleanup), 0-byte mmproj bug, StrictMode dedup, watcher-reconcile concurrency, and
shape-drift policy. Removing them would erase institutional knowledge.

## Non-goals

- No tests added (no existing modelsStore tests; pure refactor).
- No consumer-side edits.
- No behaviour change. If anything observable changes, the refactor is wrong.

## Verification

`bun run typecheck` from `src/` — passing means every consumer still sees the same
`ModelsStore` interface. Manual smoke at runtime is optional given the type
guarantee + no logic change.
