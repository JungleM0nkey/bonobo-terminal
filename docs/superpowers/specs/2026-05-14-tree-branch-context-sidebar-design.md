# Tree-Branch Context Sidebar (3D Memory Graph)

**Date:** 2026-05-14
**Status:** Design approved, pending implementation plan
**Scope:** 3D Memory Graph only. 2D Knowledge Map untouched.

## Problem

The 3D Memory Graph today shows context for the selected node across **two disjoint overlays**:

- Top-left `<ConversationSummaryPanel>` (`@bonobo/ui`) — `<MemorySummaryStats>` block + two collapsibles (Conversation, Memories). User/assistant turns grouped by `groupIndex`; tools nested under their parent assistant.
- Top-right `<MemoryDetailPanel>` (`@bonobo/ui`, host-wrapped at `src/components/memory-graph/MemoryDetailPanel.tsx`) — body + meta for the currently-selected node, with chat/memory/tool/system variants.

Two panels means duplicated identity headers, two scroll surfaces, and an asymmetric layout that competes with the 3D canvas for attention. The application's other dense information surfaces (Settings: KB, SSH, RemoteProviderGroup, ModelPanel) use a unified **tree-branch pattern** — pseudo-element trunk + horizontal stubs threading a single column of hierarchical rows — and the graph context panels do not.

## Goal

Replace both panels with **one unified tree-branch sidebar** in the top-left of the 3D canvas. Apply the existing trunk/branch CSS pattern from `src/components/settings/.../ConfigSection.module.css` + `TreeServiceRow` so the graph reads with the same visual grammar as Settings.

## Non-goals

- 2D Knowledge Map detail surfaces (`<KMapDetailSheet>`, `<KMapDetailPanel>`) — unchanged.
- Tree filtering, multi-select, drag-resize, persisted sidebar geometry — deferred.
- New tree primitive in `@bonobo/ui` — defer until a second consumer wants the geometry. Build host-side first.
- Memory body API changes — `GET /api/system/memory/:id` reused as-is via `useMemoryBody`.

## Layout

- **Position:** top-left of the 3D Memory Graph canvas (same anchor as today's `<ConversationSummaryPanel>`).
- **Sizing:** ~380px wide, fills canvas height with canvas padding. Internal scroll only. No drag-resize.
- **Right-side panel:** removed entirely. Canvas reclaims the real estate.
- **Top stats card:** removed entirely. Counts and timing totals are not surfaced in this view.

## Tree shape — pure chronological flat tree

One trunk anchored at the sidebar header icon. Every conversation graph node is a sibling row directly under the trunk. No turn-level nesting.

Ordering key:

1. User / assistant / tool nodes: ascending `messageIndex` (graph `sequence` edges).
2. Memory nodes: slot at the `messageIndex` of the assistant turn linked by their `memory-link` edge. Ties broken by Qdrant `pointId` for stability.
3. Memory nodes with no `memory-link` parent: tail of the list with a dim `unlinked` chip in the meta strip.

Tools become **siblings** of their parent assistant rather than children (current panel nests them). This matches the "pure chronological flat tree" decision and keeps the trunk geometry uniform.

## Row visuals

Geometry constants come from `ConfigSection.module.css` (trunk x = 17px, branch stub x = 9px, gutter = 26px, header height = 28px, branch anchor y = 14px, segment overlap ±4px, opacity via `color-mix(in srgb, var(--bonobo-accent) 22%, transparent)`). These are lifted to a shared `src/styles/treeBranchVars.module.css` so Settings and the graph sidebar import the same numbers.

**Collapsed row** (28px fixed height — required for branch anchor alignment):

- Left (14px): node-type icon (`user`, `assistant`, `tool`, `memory`).
- Middle (1 line, ellipsis):
    - user → first 60–80 chars of the prompt.
    - assistant → first 60–80 chars of the response.
    - tool → `<tool_name> <brief args summary>`.
    - memory → `<source_label> · <score with 2 decimals>`.
- Right (dim chip strip): relative time. Optional: `gen <ms>`, `score`, tool name.
- Far right: chevron rotating 90° on expand (mirrors `TreeServiceRow`).
- Trimmed turns: row body dim + strikethrough (current `<ConversationSummaryPanel>` behavior preserved).
- Active selection: cyan left border + slight background tint (preserved from current detail panel).

**Expanded row** unfolds inline below the row header. The trunk continues past the expansion to the next sibling; the expansion sits in the gutter to the right of the trunk with one extra indent level for its own sub-content.

1. **Body**
    - user / assistant → `<ChatStyleMessageBody>` from `@bonobo/ui`.
    - tool → monospace, pre-wrap, dark background (matches current memory body styling).
    - memory → lazy-loaded via `useMemoryBody` → `GET /api/system/memory/:id`. Loading state placeholder identical to today.
2. **Meta footer** — dim, 1 line:
    - assistant: model name + `<ModelAvatar>` + `gen <ms>` + `step <n>`.
    - tool: tool name + parent assistant ref.
    - memory: `pointId` (truncated) + score + source label.
    - All variants: absolute timestamp on hover over the relative-time chip.
3. **Connections sub-branch** — a nested mini tree under the meta footer at one indent deeper than the parent row. Sub-trunk uses the same 22% opacity geometry.
    - Chat nodes: prev/next sequence neighbors (max 2).
    - Memory nodes: top similarity links from the graph (max 5).
    - Each connection row is clickable — invokes the same `handleNodeSelect` path used by 3D node clicks and the current `<ConversationSummaryPanel>` rows. Click → camera-tween + selection ring + (now) auto-collapse old, expand new, scroll-into-view the new row's header.

## Expand / collapse model

**Selection IS expansion.** No independent open/closed state.

- `useMemoryGraphCamera.selectedNodeId` is the single source of truth.
- The selected node's row is the only expanded row. All others are collapsed.
- Tree row click → `handleNodeSelect(node)` → updates `selectedNodeId` → row collapses for previous, expands for new, sidebar scrolls the new row's header into view.
- 3D node click → identical path. Sidebar mirrors selection.
- Re-clicking the selected row's header → calls `handleNodeSelect(null)` → collapse + deselect (mirrors 3D background-click).
- Re-clicking the selected node in 3D → same toggle behavior as today.

This eliminates the need for a separate `expandedRows` set and keeps state minimal.

## Auto-scroll

When `selectedNodeId` changes, the sidebar scrolls the new row's header into view if it is outside the visible viewport. Uses `scrollIntoView({ block: "nearest", behavior: "smooth" })` with a short cancel-on-user-scroll guard to avoid fighting a manual scroll the user just initiated.

## Component boundaries

### Host (this repo)

- **New:** `src/components/memory-graph/ContextTreeSidebar.tsx` — the unified panel. Owns the tree render, expand-on-selection coupling, and auto-scroll.
- **New:** `src/components/memory-graph/ContextTreeRow.tsx` — single row component (collapsed + expanded states), parameterised by node type. Wraps `<ChatStyleMessageBody>` / monospace body / `useMemoryBody` based on `node.type`.
- **New:** `src/components/memory-graph/ContextTreeConnections.tsx` — nested sub-branch render. Pulls neighbors from the same graph data already in `useMemoryGraphData`.
- **New:** `src/hooks/system/useChronologicalTree.ts` — pure util that takes the graph data and produces the ordered `Row[]` list (memory-link parent lookup, orphan tail, trimmed-turn flags). Co-located test file under `src/hooks/__tests__/system/`.
- **Lifted:** trunk/branch CSS geometry into `src/styles/treeBranchVars.module.css` (or `:root` vars in `animations.module.css` if scoping permits). Both Settings (`ConfigSection.module.css`) and the new sidebar import these constants.

### `@bonobo/ui`

- **No new primitives.** Continues to provide `<ChatStyleMessageBody>`, `<AuthorAvatar>`, `<ModelAvatar>`, icons.
- **Deprecated, one-version overlap (target 1.7.0):** `<MemoryDetailPanel>`, `<ConversationSummaryPanel>`, `<MemorySummaryStats>`, `<ChatStyleMessageBody>` stays. Add `@deprecated` JSDoc + console warning on mount.
- **Removed in 1.8.0:** the three deprecated panels above. `<ChatStyleMessageBody>` survives (still consumed by the new sidebar).

### State / hooks

- `useMemoryGraphCamera.selectedNodeId` — unchanged, still the source of truth for selection.
- `useMemoryBody(pointId)` — unchanged, reused for memory body lazy load.
- `useMemoryGraphData()` — unchanged, the existing `POST /api/system/memory-graph` payload already carries everything the sidebar needs (sequence edges, memory-links, similarity links, scores, model/tool metadata).
- `useChronologicalTree(graphData)` — new, host-only.
- No new server endpoints. No new API request bodies.

## Removed code

- `src/components/memory-graph/MemoryDetailPanel.tsx` (host wrapper).
- `src/components/memory-graph/memoryDetailContext.tsx` (data now read directly off `node` in the row component).
- Right-side detail panel mount and its layout slot in `KnowledgeMemoryPanel.tsx` / parent layout.
- `<ConversationSummaryPanel>` and `<MemorySummaryStats>` mounts in `KnowledgeMemoryPanel.tsx`. The library exports themselves stay for 1.7.0 deprecation window.

## Migration / version notes

- `@bonobo/ui` floor stays at `^1.5.0` for the new sidebar (relies on `<ChatStyleMessageBody>` from 1.5.0; no 1.6.0 features are required).
- `CLAUDE.md` "Frontend" → "3D Memory Graph" paragraph must be rewritten in the implementation PR. The detail panel and `<ConversationSummaryPanel>` descriptions are replaced with the new sidebar description; `<MemoryStatsOverlay>` / `<MemorySummaryStats>` references removed.
- A short follow-up `@bonobo/ui` PR marks the three deprecated panels and ships 1.7.0. The 1.8.0 removal PR is filed but not merged until the host has been on 1.7.0 for one release.

## Risks and mitigations

- **Long bodies in a 380px column.** `<ChatStyleMessageBody>` already wraps; monospace tool/memory bodies need `overflow-wrap: anywhere` + horizontal scroll fallback for `<pre>` blocks. Verify against worst-case tool outputs.
- **Trunk geometry breaking when expanded row is taller than viewport.** The pseudo-element trunk is computed off the row container, not the viewport, so this is geometric — confirmed safe. Only the inline expansion area scrolls into view; trunk continues correctly past it.
- **Auto-scroll fighting user scroll.** Mitigated by the cancel-on-user-scroll guard (track a `userScrolledRecently` ref with a 300ms decay).
- **Connections sub-branch can produce noisy 5-item lists for hot memories.** Cap at 5 already in the design; revisit only if user reports clutter.
- **Camera focus on connection click.** Reuses `handleNodeSelect`, so the existing camera tween + scroll-into-view behavior is inherited. No new edge cases expected.

## Testing strategy

- **Unit:** `useChronologicalTree` — exhaustive ordering tests including memory-link parents, orphans, ties, trimmed turns, missing `messageIndex`.
- **Component:** `<ContextTreeSidebar>` selection coupling — given `selectedNodeId`, only one row is in the expanded state; changing `selectedNodeId` collapses old and expands new; clicking a connection sub-row calls `handleNodeSelect` with the right target.
- **Visual:** spot-check trunk alignment with existing Settings KB section at the same zoom level — the 14px anchors must match.
- **Manual:** trimmed turn rendering, long-body wrapping, memory body lazy-load placeholder, connection click navigation, deselect-on-re-click.

## Open questions

None blocking. Below are items that may evolve during implementation but do not need pre-answers:

- Whether the lifted geometry vars live in `treeBranchVars.module.css` (a new file) or get folded into `animations.module.css`'s `:root` block. Implementation can pick the lower-friction option.
- Exact ordering of connection sub-rows (e.g. ascending vs descending similarity score). Default: descending score for memories, sequence order for chat.
- Whether the sidebar should still render when `selectedNodeId` is null but the graph has nodes. Default: yes — show the tree, nothing expanded.
