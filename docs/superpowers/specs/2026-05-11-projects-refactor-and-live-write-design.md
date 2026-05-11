# Projects panel: minimal refactor + live model-write floating window

**Status:** Approved, ready for plan
**Date:** 2026-05-11
**Scope:** `src/components/projects/`, two new stores under `src/stores/`, three skeleton-sweep sites
**Server changes:** None — all SSE plumbing already exists

---

## Goals

1. Reduce maintenance burden in `src/components/projects/` (8 files, 1,492 LOC, shared 15KB stylesheet).
2. Show the user the model's code in flight when it edits a file linked to the active project chat.
3. Replace the legacy rotating-square spinner with the existing `<PanelLoading>` skeleton primitive in the projects panel and the two other sites that still use it.

## Non-goals

- No rewrite of `useProjects` → store, no `@dnd-kit` adoption (medium-tier refactor was explicitly deferred).
- No new server events. Existing `tool_call_delta` SSE protocol already streams the partial `content` arg for `write_file`.
- No auto-linking of unknown file paths to projects — out of scope; the trigger only fires when the model writes to an already-linked script.
- No reasoning panel inside the floating window — the model's `thinking` stream continues to render in the chat panel.

---

## Architecture

Four phases, in order. Phases 1–3 are mechanical and can ship as one PR; phase 4 lands separately.

| Phase | Theme | Risk | LOC delta |
|---|---|---|---|
| 1 | CSS split | low | 0 (move-only) |
| 2 | Skeleton sweep | low | ~−80 |
| 3 | DnD hook extraction | low | ~−80 |
| 4 | Live-write floating window | medium | ~+200 |

Net repo change is approximately neutral.

---

## Phase 1 — CSS split

`ProjectsView.module.css` (15KB) is currently imported by three components. Split:

- `ProjectsView.module.css` — keep list, header, search, drag-and-drop styles
- `ProjectDetail.module.css` — new; tabs, scripts list, conversations list, empty states
- `ProjectCodeEditor.module.css` — already exists; absorb anything currently shared

Each component imports only its own stylesheet. No selector renames; this is move-only.

**Acceptance:** `bun run lint:css` warning count does not increase; visual diff in the projects panel is zero (manual check).

---

## Phase 2 — Skeleton sweep

Replace every rotating-square spinner (`emptySpinner` + `@keyframes spinnerRotate`) with `<PanelLoading variant="list">` from `src/components/shared/PanelLoading.tsx`.

| File | Site | Replacement |
|---|---|---|
| `src/components/projects/ProjectsView.tsx:185` | project list load | `<PanelLoading variant="list" rows={6} rowHeight={48} />` |
| `src/components/projects/ProjectDetail.tsx:244` | scripts tab load | `<PanelLoading variant="list" rows={4} rowHeight={56} />` |
| `src/components/projects/ProjectDetail.tsx:293` | conversations tab load | `<PanelLoading variant="list" rows={4} rowHeight={48} />` |
| `src/components/knowledge/KnowledgeView.tsx` (use site) | knowledge list load | `<PanelLoading variant="list" />` |
| `src/components/shared/DirectoryPicker.tsx` (use site) | directory list load | `<PanelLoading variant="list" />` |

Delete the local `.emptySpinner` + `@keyframes spinnerRotate` definitions in each affected `.module.css`. Remove the deprecated comment block at `src/styles/animations.module.css:25`.

**Acceptance:** `grep -rn "spinnerRotate\|emptySpinner" src/ --exclude-dir=dist` returns zero hits.

---

## Phase 3 — DnD hook extraction

Move the hand-rolled drag-and-drop machine from `ProjectsView.tsx` into `src/hooks/useProjectListDnd.ts`.

**Signature:**
```ts
function useProjectListDnd<T extends { id: string }>(args: {
  items: T[];
  onReorder: (fromId: string, toId: string) => void | Promise<void>;
}): {
  dragState: DragState | null;
  dropTargetId: string | null;
  getItemProps: (id: string) => {
    onPointerDown: (e: React.PointerEvent) => void;
    onPointerMove: (e: React.PointerEvent) => void;
    onPointerUp: (e: React.PointerEvent) => void;
    "data-drop-target"?: "" | undefined;
    style?: React.CSSProperties;
  };
};
```

Behavior parity with current implementation. `ProjectsView` drops from 313 → ~230 LOC. No call-site changes outside `ProjectsView`.

**Acceptance:** Drag-reorder still works in the projects panel; no a11y regressions (drag uses Pointer Events as today).

---

## Phase 4 — Live model-write floating window

The headline feature. When the model calls `write_file` against a file already linked to the active conversation's project, open the existing project code editor in a new `live-write` mode and stream the model's output into it in real time.

### Trigger

Frontend-only. When an SSE `tool_calls` event arrives in `useChat`:

```
if (conversation.projectId)
  if (call.name === "write_file")
    const path = canonicalize(call.arguments.path)
    const scriptId = projectScriptsStore.pathIndex(conversation.projectId).get(path)
    if (scriptId)
      uiStore.openProjectEditor(conversation.projectId, scriptId,
        { mode: "live-write", toolCallId: call.id })
```

Canonicalization rule: resolve relative to the project's working directory; lowercase the drive prefix on Windows-style paths (we don't run on Windows today, but keeping the helper tidy avoids a footgun later).

### `projectScriptsStore` (new Zustand slice)

Single source of truth for the project → scripts mapping. Replaces the duplicated fetches currently in `ProjectDetail`.

**Shape:**
```ts
interface ProjectScriptsStore {
  byProject: Map<string, ProjectScript[]>;
  loading: Set<string>;
  loadForProject(projectId: string): Promise<void>;
  pathIndex(projectId: string): Map<string, string>; // canonicalPath → scriptId, memoized per (projectId, scripts ref)
  invalidate(projectId: string): void;
}
```

- `loadForProject` is no-op when scripts are already loaded and `projectsUpdatedSeq` hasn't bumped since.
- `pathIndex` is memoized; recomputed on `byProject.get(projectId)` reference change.
- `ProjectDetail` now reads from this store instead of calling `fetchProjectScripts` itself.
- The hook that drives chat (`useChat` or a new sibling) calls `loadForProject(activeConversation.projectId)` whenever it sees a project chat go active.

### `liveWriteStore` (new Zustand slice)

Live-write state lives outside the chat message store to avoid re-rendering the chat message list on every 80ms delta flush.

**Shape:**
```ts
interface LiveWriteEntry {
  toolCallId: string;
  scriptId: string;
  partial: string;       // latest accumulated content
  status: "writing" | "done" | "cancelled" | "error";
  startedAt: number;
}

interface LiveWriteStore {
  entries: Map<string, LiveWriteEntry>; // by toolCallId
  upsertDelta(toolCallId: string, scriptId: string, partial: string): void;
  finalize(toolCallId: string, status: "done" | "cancelled" | "error"): void;
  clear(toolCallId: string): void;
}
```

The SSE reader in `useChat` writes directly to this store on `tool_call_delta` events (filtered to `write_file`). On the corresponding `tool_result`, it calls `finalize` with `done` (success) or `cancelled`/`error` (failure). Cleanup runs ~5s after finalize so the editor has time to consume the terminal state.

### `useLiveWriteSubscription(toolCallId)` hook

Thin selector on `liveWriteStore`. Returns `{ partial, status }` for the given id, or `null` if no entry. Used by `ProjectCodeEditor` in `live-write` mode.

### `ProjectCodeEditor` mode prop

New optional prop `mode: "edit" | "live-write"` (default `"edit"`).

In `live-write` mode:
- CodeMirror is `editable={false}` while `status === "writing"`.
- Doc is replaced with `partial` on every selector update (always full accumulated value per `executeRound.ts:69-72`).
- Header shows a status pill: `<PanelLoading variant="spinner" />` shimmer + "Writing… (1.2KB)".
- Auto-scroll to end of doc on each update, debounced ~120ms (do not fight a user-scrolled-up state — only scroll if the editor was already at end before the update).
- On `status === "done"`: clear pill, re-fetch the script from disk (model may have written different bytes than the in-flight buffer in pathological cases — disk is source of truth), switch to `edit` mode.
- On `status === "cancelled" | "error"`: show toast "Write cancelled — reverting to saved version", re-fetch from disk, switch to `edit` mode.

### `uiStore.openProjectEditor` signature change

```ts
openProjectEditor(
  projectId: string,
  scriptId: string,
  opts?: { mode?: "edit" | "live-write"; toolCallId?: string },
): void
```

Existing call sites (chat link click, project detail click-through) keep the no-`opts` form. Live-write call site passes `{ mode: "live-write", toolCallId }`.

### Preemption + user-edit-loss

- If editor is already open on a different script when a live-write fires: preempt — close current, open new. User's unsaved buffer in the closed script is lost.
- If editor is open on the same script with unsaved user edits: show a `<Modal>` confirmation "The model is writing to this file. Your unsaved changes will be discarded. Continue?" with "Don't ask again" checkbox stored in `settingsStore.dismissLiveWritePreemptWarning`.
- If user dismisses the confirmation: cancel the live-write open (the model still writes the file; the user just doesn't see it streaming).

### Edge cases

| Case | Behavior |
|---|---|
| Multiple concurrent `write_file` calls | Second preempts first. Deltas for the older `toolCallId` are still recorded in the store but ignored by the editor. |
| User closes floating window mid-write | Editor unmounts; store keeps recording deltas (harmless, cleared on finalize). |
| `write_file` to a path not in script index | Trigger ignores it. No editor opens. |
| Path canonicalization mismatch | Helper unit-tested in `__tests__/canonicalPath.test.ts`; mismatch → no open (silent miss is acceptable; user still sees the write succeed via the existing inline tool result). |
| `projectsUpdatedSeq` bumps mid-write | Store invalidates, but the in-flight `liveWriteStore` entry is keyed by `toolCallId` and unaffected. |

---

## Testing strategy

Per-phase:

- **Phase 1:** Manual visual diff. No new tests.
- **Phase 2:** Snapshot the projects panel loading state. Existing `frontend-design` snapshots may need refresh.
- **Phase 3:** New `useProjectListDnd.test.tsx` covering reorder, drop-target highlight, abort on Escape.
- **Phase 4:**
  - `projectScriptsStore.test.ts` — load, invalidate, pathIndex memoization.
  - `liveWriteStore.test.ts` — upsertDelta, finalize, clear.
  - `canonicalPath.test.ts` — relative resolution, drive-prefix normalize.
  - Integration: simulate an SSE stream of `tool_call_delta` events for `write_file` and assert the editor's doc matches the final partial. Use `bun:test` with a fake EventSource.

No `*.live.ts` tests required.

---

## Out-of-scope follow-ups

These came up while scoping but are explicitly deferred:

- Unify `ProjectCodeEditor` and `GlobalProjectScriptEditor` (significant overlap; deferred to medium-tier refactor).
- Replace `useProjects` hook with a Zustand store (medium-tier).
- Adopt `@dnd-kit` (heavy refactor).
- Sweep remaining `<Loader />` / ad-hoc spinners across the rest of `src/components/` (separate roadmap).
- Auto-link unknown `write_file` paths as project scripts (different trigger model).
- Render the model's `thinking` stream inside the floating window (rejected — keeps thinking in the chat panel).

---

## Acceptance checklist

- [ ] Three CSS modules, one per component; no cross-imports.
- [ ] Zero hits for `spinnerRotate` / `emptySpinner` under `src/` (excluding `dist/`).
- [ ] `useProjectListDnd` hook ships; `ProjectsView.tsx` ≤ 240 LOC.
- [ ] Floating window opens on `write_file` to a linked script in a project chat.
- [ ] Floating window streams content as `tool_call_delta` arrives.
- [ ] Editor becomes editable after `tool_result`; doc matches on-disk file.
- [ ] Cancelled writes show toast and revert.
- [ ] Preempt confirmation appears on unsaved edits; "don't ask again" persists.
- [ ] All new tests pass under `bun test`.
- [ ] No new typecheck or lint warnings.
