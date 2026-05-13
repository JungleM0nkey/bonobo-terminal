# Tree-Branch Context Sidebar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 3D Memory Graph's split panels (top-left `<ConversationSummaryPanel>` + top-right `<MemoryDetailPanel>`) with one unified tree-branch sidebar that mirrors the trunk+branch CSS pattern already used by Settings (`ConfigSection`/`TreeServiceRow`).

**Architecture:** A new host-side `<ContextTreeSidebar>` mounts in the top-left of `MemoryGraphView`. It uses a flat chronological ordering of all conversation graph nodes (built by a new `useChronologicalTree` util) as siblings under a single trunk. The currently-selected node from `useMemoryGraphCamera` is the only expanded row; expansion renders body + meta + a nested connections sub-tree. The existing library `<MemoryDetailPanel>`, `<ConversationSummaryPanel>`, `<MemorySummaryStats>` mounts and their host wrappers are removed.

**Tech Stack:** React 19 + TypeScript, `@bonobo/ui@^1.5.0` (`<ChatStyleMessageBody>`, `<AuthorAvatar>`, `<ModelAvatar>`), CSS modules, `bun:test` for units, host-only — no server or library changes.

**Reference spec:** `docs/superpowers/specs/2026-05-14-tree-branch-context-sidebar-design.md` (commit `68c5f96`).

---

## File Structure

### Create

| File | Responsibility |
|---|---|
| `src/styles/treeBranchVars.module.css` | Shared trunk/branch geometry CSS variables (`--tree-trunk-x`, `--tree-branch-stub`, `--tree-row-gutter`, `--tree-row-header-height`, `--tree-branch-anchor-y`, `--tree-line-color`, `--tree-segment-overlap`). One source of truth for the pattern's numbers. |
| `src/components/memory-graph/ContextTreeSidebar.tsx` | Top-left panel container. Owns selection coupling, auto-scroll, render of the flat tree. |
| `src/components/memory-graph/ContextTreeSidebar.module.css` | Panel framing (position, sizing, scroll). Reuses trunk/branch from `treeBranchVars`. |
| `src/components/memory-graph/ContextTreeRow.tsx` | One row — collapsed header (28px) + inline expansion (body, meta, connections). Parametrised by `MemoryGraphNode`. |
| `src/components/memory-graph/ContextTreeRow.module.css` | Row visuals. Includes the `::before`/`::after` trunk slices using the shared vars. |
| `src/components/memory-graph/ContextTreeConnections.tsx` | Nested sub-branch under an expanded row. Computes prev/next sequence neighbors (chat) or top similarity targets (memory). |
| `src/components/memory-graph/ContextTreeConnections.module.css` | Sub-trunk geometry (one indent deeper). |
| `src/hooks/system/useChronologicalTree.ts` | Pure util — accepts `{ nodes, links }`, returns ordered `Row[]` with synthetic ordering keys, orphan flags. |
| `src/hooks/__tests__/system/useChronologicalTree.test.ts` | `bun:test` suite covering ordering, memory-link parent placement, orphans, trimmed-turn flags, tie-breaking. |
| `src/components/memory-graph/__tests__/ContextTreeRow.test.tsx` | Render tests for collapsed + each expanded variant. |
| `src/components/memory-graph/__tests__/ContextTreeSidebar.test.tsx` | Selection coupling: only one row expanded; selection change collapses old + expands new; re-click deselects. |

### Modify

- `src/components/memory-graph/MemoryGraphView.tsx` — mount `<ContextTreeSidebar>`, remove `<ConversationSummaryPanel>` + `<MemoryDetailPanel>` mounts and their dependencies (`buildDetailContext`, `detailExtras`, `activeConversation`, `activeMessages`, `userName`, `userAvatarId`, `EMPTY_DETAIL_MESSAGES`, `useConversationStore`/`useSettingsStore` selectors that were detail-panel-only).
- `src/components/settings/shared/ConfigSection.module.css` — replace inlined `17px` / `9px` / `14px` / `22%` / `±4px` / `8px gap` / `26px gutter` literals with `composes` or `var()` references against the new shared module, so Settings and the graph sidebar stay in lockstep.
- `CLAUDE.md` — rewrite the "3D Memory Graph" paragraph in the Frontend section to describe the new unified sidebar; remove `<ConversationSummaryPanel>` / `<MemorySummaryStats>` / `<MemoryDetailPanel>` mentions from that paragraph and from the "@bonobo/ui component library → Version floor" paragraph (`>=1.5.0` floor remains for `<ChatStyleMessageBody>`).

### Delete

- `src/components/memory-graph/MemoryDetailPanel.tsx`
- `src/components/memory-graph/memoryDetailContext.tsx`
- `src/components/memory-graph/ConversationSummaryPanel.tsx`

---

## Type contracts

These types are referenced across multiple tasks. Defined once here; tasks copy these signatures verbatim.

```ts
// src/hooks/system/useChronologicalTree.ts

import type { MemoryGraphNode, MemoryGraphLink } from "../../components/memory-graph/memoryGraphData";

export interface TreeRow {
  node: MemoryGraphNode;
  /** Synthetic absolute ordering key. Lower = earlier. */
  orderKey: number;
  /** True for memory nodes that have no `memory-link` parent edge. Such
   *  rows render at the tail with a dim "unlinked" chip. */
  unlinked: boolean;
  /** True for nodes flagged `kept === false`. UI dims + strikes through. */
  trimmed: boolean;
}

export function useChronologicalTree(graphData: {
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
}): TreeRow[];
```

```ts
// src/components/memory-graph/ContextTreeConnections.tsx

import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";

export interface Connection {
  node: MemoryGraphNode;
  /** "prev" / "next" for chat sequence neighbors; "similar" for memory similarity. */
  kind: "prev" | "next" | "similar";
  /** Cosine similarity score (memory similarity links only). */
  similarity?: number;
}

export function deriveConnections(
  node: MemoryGraphNode,
  nodes: MemoryGraphNode[],
  links: MemoryGraphLink[],
): Connection[];
```

```ts
// src/components/memory-graph/ContextTreeRow.tsx

import type { MemoryGraphNode } from "./memoryGraphData";
import type { TreeRow } from "../../hooks/system/useChronologicalTree";

export interface ContextTreeRowProps {
  row: TreeRow;
  expanded: boolean;
  onSelect: (node: MemoryGraphNode) => void;
  /** Forwarded to `<ContextTreeConnections>` so it can resolve neighbors
   *  from the same graph payload the parent built. */
  allNodes: MemoryGraphNode[];
  allLinks: import("./memoryGraphData").MemoryGraphLink[];
}
```

```ts
// src/components/memory-graph/ContextTreeSidebar.tsx

import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";

export interface ContextTreeSidebarProps {
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
  selectedNodeId: string | null;
  onNodeSelect: (node: MemoryGraphNode) => void;
}
```

---

### Task 1: Lift trunk/branch geometry into a shared CSS module

**Files:**
- Create: `src/styles/treeBranchVars.module.css`
- Modify: `src/components/settings/shared/ConfigSection.module.css` (replace literals with `var()` references)

- [ ] **Step 1: Create the shared vars module**

```css
/* src/styles/treeBranchVars.module.css
 *
 * Shared geometry for the application's tree-branch pattern (Settings KB
 * sections, RemoteProviderGroup, ModelPanel, and the 3D Memory Graph
 * context sidebar). Import as a CSS module side-effect from any module
 * that needs the trunk/branch geometry — these :global vars are the single
 * source of truth.
 *
 * Anchors:
 *   --tree-trunk-x          x-position of the trunk relative to the row container
 *   --tree-branch-stub      width of the horizontal "├──" branch stub
 *   --tree-row-gutter       row container's left padding (must equal trunk-x + branch-stub)
 *   --tree-row-header-height fixed row header height — branch anchor depends on this
 *   --tree-branch-anchor-y  y-offset from row top to the branch midline (== header-height / 2)
 *   --tree-segment-overlap  vertical overlap per slice that fuses adjacent trunk segments
 *   --tree-line-color       opacity-mixed color for trunks + branch stubs
 */

:global(:root) {
  --tree-trunk-x: 17px;
  --tree-branch-stub: 9px;
  --tree-row-gutter: 26px;
  --tree-row-header-height: 28px;
  --tree-branch-anchor-y: 14px;
  --tree-segment-overlap: 4px;
  --tree-line-color: color-mix(in srgb, var(--bonobo-color-text) 22%, transparent);
}
```

- [ ] **Step 2: Confirm where to import the vars from**

Run: `grep -rn "treeBranchVars\|treeBranchVars.module.css" src/ 2>/dev/null`
Expected: no matches yet — this is the first use.

Decide on side-effect import: every CSS module that consumes these vars must `composes:` from a shared class — but since these are `:global` `:root` vars, no `composes` is needed. They become available the moment the file is imported by any module on the page. Pick a single guaranteed-loaded import site: add `import "../../styles/treeBranchVars.module.css";` to `src/main.tsx` at the same level as the existing global style imports.

- [ ] **Step 3: Add the global import**

Modify `src/main.tsx` — read the top of the file first, locate the existing CSS imports (search for `import ".*\\.css"`), and add the line immediately after the last existing CSS import:

```ts
import "./styles/treeBranchVars.module.css";
```

- [ ] **Step 4: Update ConfigSection.module.css to consume the vars**

Replace literal values with var() references. Show the full edited file as the snippet — the inline literals appear on lines `40-50`, `151-161`, `166-185`, `196-227` of the current file.

```css
/* Trunk segment 1: descends from icon bottom edge to header bottom. */
.groupLabel[data-expanded]::after {
  content: "";
  position: absolute;
  left: var(--tree-trunk-x);
  top: 20px;
  bottom: 0;
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
  z-index: 0;
}

/* …subtitle::before… */
.subtitle::before {
  content: "";
  position: absolute;
  left: var(--tree-trunk-x);
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
  z-index: 0;
}

.serviceList {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 8px 8px var(--tree-row-gutter);
  position: relative;
}

.serviceList::before {
  content: "";
  position: absolute;
  left: var(--tree-trunk-x);
  top: 0;
  height: 8px;
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

.treeRow {
  position: relative;
}

.treeRow::before {
  content: "";
  position: absolute;
  left: calc(-1 * var(--tree-branch-stub));
  top: calc(-1 * var(--tree-segment-overlap));
  bottom: calc(-1 * var(--tree-segment-overlap));
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

.treeRow::after {
  content: "";
  position: absolute;
  left: calc(-1 * var(--tree-branch-stub));
  top: var(--tree-branch-anchor-y);
  width: var(--tree-branch-stub);
  height: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

.treeRow:last-of-type::before {
  bottom: calc(100% - var(--tree-branch-anchor-y));
}

.treeRow:first-of-type::before {
  top: 0;
}
```

Use `Edit` per region, not Write — the unchanged top of `ConfigSection.module.css` (lines 1-37 + the `.groupLabelLeft`, `.icon`, `.title`, etc.) should not be touched.

- [ ] **Step 5: Typecheck + visual smoke test**

Run: `cd src && bun run typecheck`
Expected: no errors.

Run: `bun run dev` (foreground). Open the app, navigate to Settings → any tree section (KB / SSH / Remote providers). Verify the trunk + branch lines look identical to before. If a line is missing or misaligned, the var name in the CSS doesn't match the one declared in step 1 — re-read both files and align.

Then stop the dev server (Ctrl+C).

- [ ] **Step 6: Commit**

```bash
git add src/styles/treeBranchVars.module.css src/main.tsx src/components/settings/shared/ConfigSection.module.css
git commit -m "refactor(styles): lift tree-branch geometry to shared vars module"
```

---

### Task 2: `useChronologicalTree` util (TDD)

**Files:**
- Create: `src/hooks/system/useChronologicalTree.ts`
- Test: `src/hooks/__tests__/system/useChronologicalTree.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/hooks/__tests__/system/useChronologicalTree.test.ts
import { describe, it, expect } from "bun:test";
import { useChronologicalTree } from "../../system/useChronologicalTree";
import type { MemoryGraphNode, MemoryGraphLink } from "../../../components/memory-graph/memoryGraphData";

function node(partial: Partial<MemoryGraphNode> & Pick<MemoryGraphNode, "id" | "type">): MemoryGraphNode {
  return {
    label: partial.id,
    fullContent: "",
    tokens: 0,
    relevance: 0,
    kept: true,
    groupIndex: 0,
    ...partial,
  } as MemoryGraphNode;
}

function link(source: string, target: string, type: MemoryGraphLink["type"], similarity = 0.5): MemoryGraphLink {
  return { source, target, similarity, type };
}

describe("useChronologicalTree", () => {
  it("orders chat nodes by messageIndex ascending", () => {
    const nodes = [
      node({ id: "a2", type: "assistant", messageIndex: 2 }),
      node({ id: "u0", type: "user", messageIndex: 0 }),
      node({ id: "u1", type: "user", messageIndex: 1 }),
    ];
    const rows = useChronologicalTree({ nodes, links: [] });
    expect(rows.map((r) => r.node.id)).toEqual(["u0", "u1", "a2"]);
  });

  it("places tool nodes as siblings (not children) of their assistant", () => {
    const nodes = [
      node({ id: "u0", type: "user", messageIndex: 0 }),
      node({ id: "a1", type: "assistant", messageIndex: 1 }),
      node({ id: "t1", type: "tool", messageIndex: 1, groupIndex: 1 }),
    ];
    const rows = useChronologicalTree({ nodes, links: [] });
    // Both assistant and tool share messageIndex=1; tie-breaks deterministically.
    expect(rows.map((r) => r.node.id)).toEqual(["u0", "a1", "t1"]);
  });

  it("slots memory nodes at their memory-link parent's messageIndex", () => {
    const nodes = [
      node({ id: "u0", type: "user", messageIndex: 0 }),
      node({ id: "a1", type: "assistant", messageIndex: 1 }),
      node({ id: "u2", type: "user", messageIndex: 2 }),
      node({ id: "m_x", type: "memory", pointId: "x" } as MemoryGraphNode),
    ];
    const links = [link("a1", "m_x", "memory-link")];
    const rows = useChronologicalTree({ nodes, links });
    // Memory linked to a1 (messageIndex=1) sits right after a1, before u2.
    expect(rows.map((r) => r.node.id)).toEqual(["u0", "a1", "m_x", "u2"]);
  });

  it("flags memory nodes without a memory-link parent as unlinked and tails them", () => {
    const nodes = [
      node({ id: "u0", type: "user", messageIndex: 0 }),
      node({ id: "m_orphan", type: "memory", pointId: "o" } as MemoryGraphNode),
    ];
    const rows = useChronologicalTree({ nodes, links: [] });
    expect(rows.map((r) => r.node.id)).toEqual(["u0", "m_orphan"]);
    const orphan = rows.find((r) => r.node.id === "m_orphan")!;
    expect(orphan.unlinked).toBe(true);
  });

  it("flags kept=false nodes as trimmed", () => {
    const nodes = [
      node({ id: "u0", type: "user", messageIndex: 0, kept: false }),
      node({ id: "u1", type: "user", messageIndex: 1, kept: true }),
    ];
    const rows = useChronologicalTree({ nodes, links: [] });
    expect(rows[0].trimmed).toBe(true);
    expect(rows[1].trimmed).toBe(false);
  });

  it("breaks memory-vs-memory ties at the same parent index by pointId for stability", () => {
    const nodes = [
      node({ id: "a0", type: "assistant", messageIndex: 0 }),
      node({ id: "m_b", type: "memory", pointId: "b" } as MemoryGraphNode),
      node({ id: "m_a", type: "memory", pointId: "a" } as MemoryGraphNode),
    ];
    const links = [
      link("a0", "m_b", "memory-link"),
      link("a0", "m_a", "memory-link"),
    ];
    const rows = useChronologicalTree({ nodes, links });
    expect(rows.map((r) => r.node.id)).toEqual(["a0", "m_a", "m_b"]);
  });

  it("returns an empty list for empty input", () => {
    expect(useChronologicalTree({ nodes: [], links: [] })).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd src && bun test src/hooks/__tests__/system/useChronologicalTree.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the util**

```ts
// src/hooks/system/useChronologicalTree.ts
/**
 * Builds the flat chronological tree row list consumed by
 * `<ContextTreeSidebar>`. Pure util — despite the `use` prefix it does not
 * hook into React state. Memoize at the call site.
 *
 * Ordering:
 *   1. user / assistant / tool nodes: ascending `messageIndex`. Nodes with
 *      no `messageIndex` (e.g. the synthetic `system` node) get
 *      messageIndex = -1 so they lead the list.
 *   2. memory nodes: slot at their memory-link parent assistant's
 *      `messageIndex` + 0.5 epsilon (immediately after the parent).
 *      Multiple memories on the same parent break ties by ascending pointId.
 *   3. orphan memory nodes (no memory-link edge): tail with orderKey = +Infinity,
 *      tie-broken by pointId. Flagged `unlinked: true`.
 *   4. Stable secondary tie-break across types: type rank
 *      (user=0, assistant=1, tool=2, memory=3, system=4) then id.
 */

import type {
  MemoryGraphNode,
  MemoryGraphLink,
} from "../../components/memory-graph/memoryGraphData";

export interface TreeRow {
  node: MemoryGraphNode;
  orderKey: number;
  unlinked: boolean;
  trimmed: boolean;
}

const TYPE_RANK: Record<MemoryGraphNode["type"], number> = {
  system: 4,
  user: 0,
  assistant: 1,
  tool: 2,
  memory: 3,
};

function endpointId(endpoint: MemoryGraphLink["source"] | MemoryGraphLink["target"]): string {
  if (typeof endpoint === "string") return endpoint;
  if (endpoint && typeof endpoint === "object" && "id" in endpoint) {
    return String((endpoint as { id: unknown }).id);
  }
  return "";
}

export function useChronologicalTree(graphData: {
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
}): TreeRow[] {
  const { nodes, links } = graphData;

  // Index assistant/user/tool nodes by id so we can look up memory-link parents.
  const nodeById = new Map<string, MemoryGraphNode>();
  for (const n of nodes) nodeById.set(n.id, n);

  // Each memory node's parent assistant (via the first memory-link edge that
  // points at it from a non-memory node).
  const memoryParentIndex = new Map<string, number>();
  for (const l of links) {
    if (l.type !== "memory-link") continue;
    const src = endpointId(l.source);
    const tgt = endpointId(l.target);
    // memory-link edges go assistant -> memory; tolerate either direction.
    const a = nodeById.get(src);
    const b = nodeById.get(tgt);
    const memoryNode = a?.type === "memory" ? a : b?.type === "memory" ? b : null;
    const parentNode = a?.type !== "memory" ? a : b?.type !== "memory" ? b : null;
    if (!memoryNode || !parentNode) continue;
    if (parentNode.messageIndex == null) continue;
    // First-write wins (stable when multiple links converge on one memory).
    if (!memoryParentIndex.has(memoryNode.id)) {
      memoryParentIndex.set(memoryNode.id, parentNode.messageIndex);
    }
  }

  const rows: TreeRow[] = nodes.map((node) => {
    const trimmed = node.kept === false;
    if (node.type === "memory") {
      const parentIdx = memoryParentIndex.get(node.id);
      if (parentIdx == null) {
        return { node, orderKey: Number.POSITIVE_INFINITY, unlinked: true, trimmed };
      }
      // +0.5 so memories slot between the parent assistant and the next message.
      return { node, orderKey: parentIdx + 0.5, unlinked: false, trimmed };
    }
    const idx = node.messageIndex == null ? -1 : node.messageIndex;
    return { node, orderKey: idx, unlinked: false, trimmed };
  });

  rows.sort((a, b) => {
    if (a.orderKey !== b.orderKey) return a.orderKey - b.orderKey;
    // Same-bucket tie-break:
    //   1) type rank
    //   2) memory pointId / node id
    const ra = TYPE_RANK[a.node.type];
    const rb = TYPE_RANK[b.node.type];
    if (ra !== rb) return ra - rb;
    const aKey = a.node.type === "memory"
      ? String((a.node as { pointId?: string }).pointId ?? a.node.id)
      : a.node.id;
    const bKey = b.node.type === "memory"
      ? String((b.node as { pointId?: string }).pointId ?? b.node.id)
      : b.node.id;
    return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
  });

  return rows;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd src && bun test src/hooks/__tests__/system/useChronologicalTree.test.ts`
Expected: PASS for all 7 cases.

- [ ] **Step 5: Commit**

```bash
git add src/hooks/system/useChronologicalTree.ts src/hooks/__tests__/system/useChronologicalTree.test.ts
git commit -m "feat(memory-graph): useChronologicalTree util for flat tree ordering"
```

---

### Task 3: `deriveConnections` util (TDD)

**Files:**
- Create: `src/components/memory-graph/contextTreeConnections.ts` (pure util; the component lives in step 5 below)
- Test: `src/components/memory-graph/__tests__/contextTreeConnections.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/components/memory-graph/__tests__/contextTreeConnections.test.ts
import { describe, it, expect } from "bun:test";
import { deriveConnections } from "../contextTreeConnections";
import type { MemoryGraphNode, MemoryGraphLink } from "../memoryGraphData";

function n(partial: Partial<MemoryGraphNode> & Pick<MemoryGraphNode, "id" | "type">): MemoryGraphNode {
  return {
    label: partial.id,
    fullContent: "",
    tokens: 0,
    relevance: 0,
    kept: true,
    groupIndex: 0,
    ...partial,
  } as MemoryGraphNode;
}

function l(source: string, target: string, type: MemoryGraphLink["type"], similarity = 0.5): MemoryGraphLink {
  return { source, target, similarity, type };
}

describe("deriveConnections", () => {
  it("returns prev + next sequence neighbors for a chat node", () => {
    const nodes = [
      n({ id: "u0", type: "user", messageIndex: 0 }),
      n({ id: "a1", type: "assistant", messageIndex: 1 }),
      n({ id: "u2", type: "user", messageIndex: 2 }),
    ];
    const links = [l("u0", "a1", "sequence"), l("a1", "u2", "sequence")];
    const conns = deriveConnections(nodes[1], nodes, links);
    expect(conns.map((c) => `${c.kind}:${c.node.id}`)).toEqual(["prev:u0", "next:u2"]);
  });

  it("returns top similarity neighbors for a memory node, descending score, max 5", () => {
    const memNode = n({ id: "m", type: "memory" });
    const targets = Array.from({ length: 7 }, (_, i) =>
      n({ id: `m${i}`, type: "memory" }),
    );
    const links = targets.map((t, i) => l("m", t.id, "similarity", 0.9 - i * 0.1));
    const conns = deriveConnections(memNode, [memNode, ...targets], links);
    expect(conns.length).toBe(5);
    expect(conns.every((c) => c.kind === "similar")).toBe(true);
    expect(conns.map((c) => c.node.id)).toEqual(["m0", "m1", "m2", "m3", "m4"]);
  });

  it("returns empty array for an isolated node", () => {
    const node = n({ id: "x", type: "user", messageIndex: 0 });
    expect(deriveConnections(node, [node], [])).toEqual([]);
  });

  it("never includes the input node in its own connections", () => {
    const a = n({ id: "a", type: "assistant", messageIndex: 1 });
    const conns = deriveConnections(a, [a], [l("a", "a", "sequence")]);
    expect(conns).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd src && bun test src/components/memory-graph/__tests__/contextTreeConnections.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the util**

```ts
// src/components/memory-graph/contextTreeConnections.ts
/**
 * Pure neighbor-derivation for the expanded-row "Connections" sub-branch.
 * Separated from the React component so it stays unit-testable.
 *
 * Chat / system / tool nodes:
 *   - prev: predecessor via a `sequence` edge.
 *   - next: successor via a `sequence` edge.
 *
 * Memory nodes:
 *   - top N (default 5) `similarity` neighbors, descending similarity.
 */

import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";

export interface Connection {
  node: MemoryGraphNode;
  kind: "prev" | "next" | "similar";
  similarity?: number;
}

const MAX_SIMILAR = 5;

function endpointId(endpoint: MemoryGraphLink["source"] | MemoryGraphLink["target"]): string {
  if (typeof endpoint === "string") return endpoint;
  if (endpoint && typeof endpoint === "object" && "id" in endpoint) {
    return String((endpoint as { id: unknown }).id);
  }
  return "";
}

export function deriveConnections(
  node: MemoryGraphNode,
  nodes: MemoryGraphNode[],
  links: MemoryGraphLink[],
): Connection[] {
  const byId = new Map<string, MemoryGraphNode>();
  for (const n of nodes) byId.set(n.id, n);

  if (node.type === "memory") {
    const similar: Connection[] = [];
    for (const link of links) {
      if (link.type !== "similarity") continue;
      const src = endpointId(link.source);
      const tgt = endpointId(link.target);
      const otherId = src === node.id ? tgt : tgt === node.id ? src : null;
      if (!otherId || otherId === node.id) continue;
      const other = byId.get(otherId);
      if (!other) continue;
      similar.push({ node: other, kind: "similar", similarity: link.similarity });
    }
    similar.sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
    return similar.slice(0, MAX_SIMILAR);
  }

  let prev: Connection | null = null;
  let next: Connection | null = null;
  for (const link of links) {
    if (link.type !== "sequence") continue;
    const src = endpointId(link.source);
    const tgt = endpointId(link.target);
    if (src === node.id && tgt !== node.id) {
      const target = byId.get(tgt);
      if (target) next = { node: target, kind: "next" };
    } else if (tgt === node.id && src !== node.id) {
      const source = byId.get(src);
      if (source) prev = { node: source, kind: "prev" };
    }
  }
  return [prev, next].filter((c): c is Connection => c !== null);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd src && bun test src/components/memory-graph/__tests__/contextTreeConnections.test.ts`
Expected: PASS — all 4 cases.

- [ ] **Step 5: Commit**

```bash
git add src/components/memory-graph/contextTreeConnections.ts src/components/memory-graph/__tests__/contextTreeConnections.test.ts
git commit -m "feat(memory-graph): deriveConnections util for tree sub-branch"
```

---

### Task 4: `<ContextTreeConnections>` component

**Files:**
- Create: `src/components/memory-graph/ContextTreeConnections.tsx`
- Create: `src/components/memory-graph/ContextTreeConnections.module.css`

No new tests — this component is a thin presentational wrapper around the util. Visual verification happens in Task 7's UI smoke test.

- [ ] **Step 1: Create the component**

```tsx
// src/components/memory-graph/ContextTreeConnections.tsx
/**
 * Nested mini sub-tree rendered under an expanded `<ContextTreeRow>`'s
 * meta footer. Lists prev/next sequence neighbors (chat) or top similarity
 * neighbors (memory). Click → select.
 */

import { useMemo } from "react";
import { IconArrowUp, IconArrowDown, IconLink } from "@tabler/icons-react";
import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import { deriveConnections, type Connection } from "./contextTreeConnections";
import classes from "./ContextTreeConnections.module.css";

export interface ContextTreeConnectionsProps {
  node: MemoryGraphNode;
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
  onSelect: (node: MemoryGraphNode) => void;
}

function kindIcon(kind: Connection["kind"]) {
  if (kind === "prev") return <IconArrowUp size={11} />;
  if (kind === "next") return <IconArrowDown size={11} />;
  return <IconLink size={11} />;
}

function labelFor(c: Connection): string {
  const preview = c.node.label.length > 50 ? c.node.label.slice(0, 50) + "…" : c.node.label;
  if (c.kind === "similar" && c.similarity != null) {
    return `${preview} · ${c.similarity.toFixed(2)}`;
  }
  return preview;
}

export function ContextTreeConnections({ node, nodes, links, onSelect }: ContextTreeConnectionsProps) {
  const connections = useMemo(() => deriveConnections(node, nodes, links), [node, nodes, links]);
  if (connections.length === 0) return null;

  return (
    <div className={classes.subTree}>
      <div className={classes.subTreeHeader}>Connections</div>
      <ul className={classes.subList}>
        {connections.map((c) => (
          <li key={`${c.kind}:${c.node.id}`} className={classes.subRow}>
            <button
              type="button"
              className={classes.subRowButton}
              onClick={() => onSelect(c.node)}
              title={c.node.label}
            >
              <span className={classes.subRowIcon}>{kindIcon(c.kind)}</span>
              <span className={classes.subRowLabel}>{labelFor(c)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
```

- [ ] **Step 2: Create the CSS module**

```css
/* src/components/memory-graph/ContextTreeConnections.module.css
 *
 * Sub-tree visuals — one indent deeper than the parent row. Uses the same
 * trunk/branch geometry vars; the indent is provided by the parent
 * <ContextTreeRow> wrapper.
 */

.subTree {
  margin-top: 6px;
  padding-left: var(--tree-row-gutter);
  position: relative;
}

.subTree::before {
  content: "";
  position: absolute;
  left: var(--tree-trunk-x);
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

.subTreeHeader {
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--bonobo-color-dimmed);
  padding: 2px 0 4px 0;
}

.subList {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.subRow {
  position: relative;
  padding-left: 0;
}

.subRow::before {
  content: "";
  position: absolute;
  left: calc(-1 * var(--tree-branch-stub));
  top: calc(-1 * var(--tree-segment-overlap));
  bottom: calc(-1 * var(--tree-segment-overlap));
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

.subRow::after {
  content: "";
  position: absolute;
  left: calc(-1 * var(--tree-branch-stub));
  top: 50%;
  width: var(--tree-branch-stub);
  height: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

.subRow:last-of-type::before {
  bottom: 50%;
}

.subRow:first-of-type::before {
  top: 0;
}

.subRowButton {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 3px 6px;
  background: transparent;
  border: none;
  border-radius: 3px;
  color: var(--bonobo-color-gray-3);
  font-family: var(--font-mono);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
  transition: background var(--duration-base, 80ms) var(--ease-default, ease);
}

.subRowButton:hover {
  background: color-mix(in srgb, var(--bonobo-color-text) 8%, transparent);
}

.subRowIcon {
  display: inline-flex;
  align-items: center;
  color: var(--bonobo-color-dimmed);
  flex-shrink: 0;
}

.subRowLabel {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}
```

- [ ] **Step 3: Typecheck**

Run: `cd src && bun run typecheck`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add src/components/memory-graph/ContextTreeConnections.tsx src/components/memory-graph/ContextTreeConnections.module.css
git commit -m "feat(memory-graph): ContextTreeConnections sub-tree component"
```

---

### Task 5: `<ContextTreeRow>` component (collapsed + expanded)

**Files:**
- Create: `src/components/memory-graph/ContextTreeRow.tsx`
- Create: `src/components/memory-graph/ContextTreeRow.module.css`
- Test: `src/components/memory-graph/__tests__/ContextTreeRow.test.tsx`

- [ ] **Step 1: Write the failing tests**

```tsx
// src/components/memory-graph/__tests__/ContextTreeRow.test.tsx
import { describe, it, expect } from "bun:test";
import { renderToString } from "react-dom/server";
import { ContextTreeRow } from "../ContextTreeRow";
import type { MemoryGraphNode } from "../memoryGraphData";
import type { TreeRow } from "../../../hooks/system/useChronologicalTree";

function row(partial: Partial<MemoryGraphNode> & Pick<MemoryGraphNode, "id" | "type">, overrides: Partial<TreeRow> = {}): TreeRow {
  return {
    node: {
      label: partial.id,
      fullContent: "",
      tokens: 0,
      relevance: 0,
      kept: true,
      groupIndex: 0,
      ...partial,
    } as MemoryGraphNode,
    orderKey: 0,
    unlinked: false,
    trimmed: false,
    ...overrides,
  };
}

describe("<ContextTreeRow>", () => {
  it("renders collapsed: shows label and node-type icon, no body", () => {
    const r = row({ id: "u1", type: "user", label: "hello there" });
    const html = renderToString(
      <ContextTreeRow row={r} expanded={false} onSelect={() => {}} allNodes={[r.node]} allLinks={[]} />,
    );
    expect(html).toContain("hello there");
    // body wrapper present only when expanded
    expect(html).not.toContain("data-expanded-body");
  });

  it("renders expanded: shows body wrapper", () => {
    const r = row({ id: "u1", type: "user", label: "hi", fullContent: "hello body" });
    const html = renderToString(
      <ContextTreeRow row={r} expanded={true} onSelect={() => {}} allNodes={[r.node]} allLinks={[]} />,
    );
    expect(html).toContain("data-expanded-body");
    expect(html).toContain("hello body");
  });

  it("applies the trimmed class when row.trimmed is true", () => {
    const r = row({ id: "u1", type: "user", label: "old turn" }, { trimmed: true });
    const html = renderToString(
      <ContextTreeRow row={r} expanded={false} onSelect={() => {}} allNodes={[r.node]} allLinks={[]} />,
    );
    expect(html).toMatch(/class="[^"]*trimmed[^"]*"/);
  });

  it("shows an 'unlinked' chip for orphan memory rows", () => {
    const r = row({ id: "m1", type: "memory", label: "orphan" }, { unlinked: true });
    const html = renderToString(
      <ContextTreeRow row={r} expanded={false} onSelect={() => {}} allNodes={[r.node]} allLinks={[]} />,
    );
    expect(html.toLowerCase()).toContain("unlinked");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd src && bun test src/components/memory-graph/__tests__/ContextTreeRow.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the component**

```tsx
// src/components/memory-graph/ContextTreeRow.tsx
/**
 * Single row in the unified context tree. Collapsed: 28px header
 * (icon + label + meta chips + chevron). Expanded: body + meta footer +
 * <ContextTreeConnections>.
 *
 * The collapsed-row header height is fixed at 28px (via
 * --tree-row-header-height) so the branch stub anchored at 14px lines up
 * regardless of expand state.
 */

import { useEffect, useRef, type ReactNode } from "react";
import {
  IconChevronRight,
  IconUser,
  IconRobot,
  IconTool,
  IconBrain,
  IconTerminal2,
} from "@tabler/icons-react";
import { ChatStyleMessageBody } from "@bonobo/ui";
import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import type { TreeRow } from "../../hooks/system/useChronologicalTree";
import { useMemoryBody } from "./useMemoryBody.js";
import { ContextTreeConnections } from "./ContextTreeConnections";
import classes from "./ContextTreeRow.module.css";

export interface ContextTreeRowProps {
  row: TreeRow;
  expanded: boolean;
  onSelect: (node: MemoryGraphNode) => void;
  allNodes: MemoryGraphNode[];
  allLinks: MemoryGraphLink[];
}

function typeIcon(type: MemoryGraphNode["type"]): ReactNode {
  const size = 12;
  switch (type) {
    case "user": return <IconUser size={size} />;
    case "assistant": return <IconRobot size={size} />;
    case "tool": return <IconTool size={size} />;
    case "memory": return <IconBrain size={size} />;
    case "system": return <IconTerminal2 size={size} />;
  }
}

function previewLabel(node: MemoryGraphNode): string {
  const max = 70;
  const text = node.label || "";
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function formatRelative(ms: number | undefined): string {
  if (ms == null) return "";
  const delta = Date.now() - ms;
  if (delta < 60_000) return "now";
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h`;
  return `${Math.floor(delta / 86_400_000)}d`;
}

export function ContextTreeRow({ row, expanded, onSelect, allNodes, allLinks }: ContextTreeRowProps) {
  const { node, unlinked, trimmed } = row;
  const headerRef = useRef<HTMLButtonElement>(null);

  // Lazy memory body (only fetched when the row is expanded AND it's a memory).
  const pointId = expanded && node.type === "memory"
    ? (node as { pointId?: string }).pointId ?? null
    : null;
  const memBody = useMemoryBody(pointId);

  // Auto-scroll the row header into view when it becomes selected/expanded.
  useEffect(() => {
    if (!expanded) return;
    const el = headerRef.current;
    if (!el) return;
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [expanded]);

  const rowClass = [
    classes.row,
    expanded ? classes.expanded : "",
    trimmed ? classes.trimmed : "",
  ].filter(Boolean).join(" ");

  return (
    <li className={rowClass} data-expanded={expanded || undefined}>
      <button
        ref={headerRef}
        type="button"
        className={classes.header}
        onClick={() => onSelect(node)}
      >
        <span className={classes.chevron} data-open={expanded || undefined}>
          <IconChevronRight size={11} />
        </span>
        <span className={classes.icon}>{typeIcon(node.type)}</span>
        <span className={classes.label} title={node.label}>{previewLabel(node)}</span>
        <span className={classes.metaChips}>
          {unlinked && <span className={classes.unlinkedChip}>unlinked</span>}
          {node.type === "memory" && typeof (node as { score?: unknown }).score === "number" && (
            <span className={classes.chip}>
              {((node as { score: number }).score).toFixed(2)}
            </span>
          )}
          {node.type === "assistant" && node.generationMs != null && (
            <span className={classes.chip}>{Math.round(node.generationMs)}ms</span>
          )}
          {node.timestamp != null && (
            <span className={classes.chip}>{formatRelative(node.timestamp)}</span>
          )}
        </span>
      </button>

      {expanded && (
        <div className={classes.body} data-expanded-body>
          {renderBody(node, memBody)}
          {renderMetaFooter(node)}
          <ContextTreeConnections
            node={node}
            nodes={allNodes}
            links={allLinks}
            onSelect={onSelect}
          />
        </div>
      )}
    </li>
  );
}

function renderBody(node: MemoryGraphNode, memBody: ReturnType<typeof useMemoryBody>): ReactNode {
  if (node.type === "user" || node.type === "assistant") {
    if (!node.fullContent) return <BodyText text="(no content)" dim />;
    return <ChatStyleMessageBody role={node.type} text={node.fullContent} maxHeight={320} />;
  }
  if (node.type === "tool") {
    return <BodyText text={node.fullContent || node.label} mono />;
  }
  if (node.type === "memory") {
    if (memBody.loading) return <BodyText text="Loading…" dim />;
    if (memBody.data) return <BodyText text={memBody.data.content} mono />;
    if (memBody.error) return <BodyText text={`(${memBody.error})`} dim />;
    if (node.fullContent) return <BodyText text={node.fullContent} mono />;
    return <BodyText text={node.label} dim />;
  }
  // system
  return <BodyText text={node.fullContent || node.label} mono />;
}

function renderMetaFooter(node: MemoryGraphNode): ReactNode {
  const parts: string[] = [];
  if (node.type === "assistant") {
    if (node.generationMs != null) parts.push(`gen ${Math.round(node.generationMs)}ms`);
    if (node.stepCount != null) parts.push(`step ${node.stepCount}`);
  }
  if (node.type === "memory") {
    const pid = (node as { pointId?: string }).pointId;
    if (pid) parts.push(`id ${pid.slice(0, 8)}`);
  }
  if (node.timestamp != null) parts.push(new Date(node.timestamp).toLocaleString());
  if (parts.length === 0) return null;
  return <div className={classes.metaFooter}>{parts.join(" · ")}</div>;
}

function BodyText({ text, dim = false, mono = false }: { text: string; dim?: boolean; mono?: boolean }) {
  return (
    <div
      className={[
        classes.bodyText,
        mono ? classes.bodyMono : "",
        dim ? classes.bodyDim : "",
      ].filter(Boolean).join(" ")}
    >
      {text}
    </div>
  );
}
```

- [ ] **Step 4: Create the CSS module**

```css
/* src/components/memory-graph/ContextTreeRow.module.css */

.row {
  position: relative;
  /* Trunk + branch geometry — paint outside the row's background. */
}

.row::before {
  content: "";
  position: absolute;
  left: calc(-1 * var(--tree-branch-stub));
  top: calc(-1 * var(--tree-segment-overlap));
  bottom: calc(-1 * var(--tree-segment-overlap));
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

.row::after {
  content: "";
  position: absolute;
  left: calc(-1 * var(--tree-branch-stub));
  top: var(--tree-branch-anchor-y);
  width: var(--tree-branch-stub);
  height: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

.row:last-of-type::before {
  bottom: calc(100% - var(--tree-branch-anchor-y));
}

.row:first-of-type::before {
  top: 0;
}

/* ── Header (collapsed row) ───────────────────────────── */

.header {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: var(--tree-row-header-height);
  padding: 0 8px;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: var(--bonobo-color-gray-3);
  font-family: var(--font-mono);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
  transition: background var(--duration-base, 80ms) var(--ease-default, ease);
}

.header:hover {
  background: color-mix(in srgb, var(--bonobo-color-text) 6%, transparent);
}

.row.expanded > .header {
  background: color-mix(in srgb, var(--bonobo-color-text) 8%, transparent);
  border-left: 2px solid #06b6d4;
  padding-left: 6px;
}

.chevron {
  display: inline-flex;
  align-items: center;
  color: var(--bonobo-color-dimmed);
  transition: transform var(--duration-base, 80ms) var(--ease-default, ease);
}

.chevron[data-open] { transform: rotate(90deg); }

.icon {
  display: inline-flex;
  align-items: center;
  color: var(--bonobo-color-dimmed);
  flex-shrink: 0;
}

.label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.metaChips {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  flex-shrink: 0;
}

.chip {
  font-size: 9px;
  color: var(--bonobo-color-dimmed);
  padding: 1px 4px;
  border: 1px solid color-mix(in srgb, var(--bonobo-color-text) 14%, transparent);
  border-radius: 2px;
}

.unlinkedChip {
  font-size: 9px;
  color: color-mix(in srgb, var(--bonobo-color-text) 50%, transparent);
  padding: 1px 4px;
  font-style: italic;
}

.trimmed > .header {
  opacity: 0.55;
  text-decoration: line-through;
  text-decoration-color: color-mix(in srgb, var(--bonobo-color-text) 30%, transparent);
}

/* ── Expanded body ─────────────────────────────────────── */

.body {
  padding: 8px 8px 10px 30px; /* aligns with title text column */
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bodyText {
  font-size: 11px;
  line-height: 1.55;
  color: var(--bonobo-color-gray-3);
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  max-height: 60vh;
  overflow-y: auto;
  padding: 10px 12px;
  background: var(--bonobo-color-dark-6);
  border-left: 2px solid color-mix(in srgb, #06b6d4 60%, transparent);
}

.bodyMono {
  font-family: var(--font-mono);
}

.bodyDim {
  color: var(--bonobo-color-dimmed);
  font-style: italic;
}

.metaFooter {
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--bonobo-color-dimmed);
  letter-spacing: 0.02em;
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd src && bun test src/components/memory-graph/__tests__/ContextTreeRow.test.tsx`
Expected: PASS — all 4 cases.

- [ ] **Step 6: Typecheck**

Run: `cd src && bun run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/components/memory-graph/ContextTreeRow.tsx src/components/memory-graph/ContextTreeRow.module.css src/components/memory-graph/__tests__/ContextTreeRow.test.tsx
git commit -m "feat(memory-graph): ContextTreeRow component (collapsed + expanded)"
```

---

### Task 6: `<ContextTreeSidebar>` panel + selection coupling

**Files:**
- Create: `src/components/memory-graph/ContextTreeSidebar.tsx`
- Create: `src/components/memory-graph/ContextTreeSidebar.module.css`
- Test: `src/components/memory-graph/__tests__/ContextTreeSidebar.test.tsx`

- [ ] **Step 1: Write the failing tests**

```tsx
// src/components/memory-graph/__tests__/ContextTreeSidebar.test.tsx
import { describe, it, expect } from "bun:test";
import { renderToString } from "react-dom/server";
import { ContextTreeSidebar } from "../ContextTreeSidebar";
import type { MemoryGraphNode } from "../memoryGraphData";

function n(partial: Partial<MemoryGraphNode> & Pick<MemoryGraphNode, "id" | "type">): MemoryGraphNode {
  return {
    label: partial.id,
    fullContent: "",
    tokens: 0,
    relevance: 0,
    kept: true,
    groupIndex: 0,
    ...partial,
  } as MemoryGraphNode;
}

describe("<ContextTreeSidebar>", () => {
  it("renders nothing when nodes is empty", () => {
    const html = renderToString(
      <ContextTreeSidebar nodes={[]} links={[]} selectedNodeId={null} onNodeSelect={() => {}} />,
    );
    expect(html).toBe("");
  });

  it("renders one row per node in chronological order", () => {
    const nodes = [
      n({ id: "a1", type: "assistant", messageIndex: 1, label: "second" }),
      n({ id: "u0", type: "user", messageIndex: 0, label: "first" }),
    ];
    const html = renderToString(
      <ContextTreeSidebar nodes={nodes} links={[]} selectedNodeId={null} onNodeSelect={() => {}} />,
    );
    expect(html.indexOf("first")).toBeLessThan(html.indexOf("second"));
  });

  it("renders the selected row in expanded state and others collapsed", () => {
    const nodes = [
      n({ id: "u0", type: "user", messageIndex: 0, label: "first", fullContent: "FIRST_BODY" }),
      n({ id: "u1", type: "user", messageIndex: 1, label: "second", fullContent: "SECOND_BODY" }),
    ];
    const html = renderToString(
      <ContextTreeSidebar nodes={nodes} links={[]} selectedNodeId="u1" onNodeSelect={() => {}} />,
    );
    // Selected row's body content is in the DOM.
    expect(html).toContain("SECOND_BODY");
    // Non-selected row's body is not.
    expect(html).not.toContain("FIRST_BODY");
  });

  it("renders nothing when nodes is empty even with stale selectedNodeId", () => {
    const html = renderToString(
      <ContextTreeSidebar nodes={[]} links={[]} selectedNodeId="ghost" onNodeSelect={() => {}} />,
    );
    expect(html).toBe("");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd src && bun test src/components/memory-graph/__tests__/ContextTreeSidebar.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the panel**

```tsx
// src/components/memory-graph/ContextTreeSidebar.tsx
/**
 * Unified top-left context sidebar for the 3D Memory Graph. Replaces the
 * previous `<ConversationSummaryPanel>` + `<MemoryDetailPanel>` split.
 *
 * Tree shape: pure chronological flat tree built by `useChronologicalTree`.
 * Selection IS expansion — only the row whose node matches
 * `selectedNodeId` is expanded. No independent open/closed state.
 */

import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import { useChronologicalTree } from "../../hooks/system/useChronologicalTree";
import { ContextTreeRow } from "./ContextTreeRow";
import classes from "./ContextTreeSidebar.module.css";

export interface ContextTreeSidebarProps {
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
  selectedNodeId: string | null;
  onNodeSelect: (node: MemoryGraphNode) => void;
}

export function ContextTreeSidebar({
  nodes,
  links,
  selectedNodeId,
  onNodeSelect,
}: ContextTreeSidebarProps) {
  // `useChronologicalTree` is named for spec consistency but is a pure
  // function — call directly. The sort is O(n log n) over the conversation
  // node set (typically < 200), cheap to redo per render. `useMemo` is
  // omitted to avoid eslint-react-hooks false positives on the
  // hook-named-but-not-a-hook util.
  const rows = useChronologicalTree({ nodes, links });
  if (rows.length === 0) return null;

  return (
    <aside className={classes.panel} aria-label="Conversation context">
      <header className={classes.header}>
        <span className={classes.headerIcon} />
        <span className={classes.headerTitle}>Context</span>
      </header>
      <ul className={classes.list}>
        {rows.map((row) => (
          <ContextTreeRow
            key={row.node.id}
            row={row}
            expanded={row.node.id === selectedNodeId}
            onSelect={onNodeSelect}
            allNodes={nodes}
            allLinks={links}
          />
        ))}
      </ul>
    </aside>
  );
}
```

- [ ] **Step 4: Create the CSS module**

```css
/* src/components/memory-graph/ContextTreeSidebar.module.css */

.panel {
  position: absolute;
  top: 12px;
  left: 12px;
  width: 380px;
  max-height: calc(100% - 24px);
  display: flex;
  flex-direction: column;
  background: color-mix(in srgb, var(--bonobo-color-dark-7) 92%, transparent);
  backdrop-filter: blur(6px);
  border: 1px solid color-mix(in srgb, var(--bonobo-color-text) 10%, transparent);
  border-radius: 6px;
  z-index: 5;
  overflow: hidden;
}

/* ── Header (anchors trunk segment 1) ──────────────────── */

.header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px 4px;
  background: var(--bonobo-surface-elevated);
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--bonobo-color-dimmed);
  user-select: none;
  position: relative;
}

/* Trunk segment 1: descends from icon bottom edge to header bottom. */
.header::after {
  content: "";
  position: absolute;
  left: var(--tree-trunk-x);
  top: 20px;
  bottom: 0;
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

.headerIcon {
  width: 14px;
  height: 14px;
  background: color-mix(in srgb, var(--bonobo-color-text) 35%, transparent);
  border-radius: 2px;
  flex-shrink: 0;
}

.headerTitle {
  flex: 1;
}

/* ── Row list ──────────────────────────────────────────── */

.list {
  list-style: none;
  margin: 0;
  padding: 8px 8px 8px var(--tree-row-gutter);
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
  position: relative;
  flex: 1;
}

/* Trunk segment 3: bridges the list's top padding (8px). */
.list::before {
  content: "";
  position: absolute;
  left: var(--tree-trunk-x);
  top: 0;
  height: 8px;
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd src && bun test src/components/memory-graph/__tests__/ContextTreeSidebar.test.tsx`
Expected: PASS — all 4 cases.

- [ ] **Step 6: Typecheck**

Run: `cd src && bun run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/components/memory-graph/ContextTreeSidebar.tsx src/components/memory-graph/ContextTreeSidebar.module.css src/components/memory-graph/__tests__/ContextTreeSidebar.test.tsx
git commit -m "feat(memory-graph): ContextTreeSidebar — unified tree-branch panel"
```

---

### Task 7: Wire `<ContextTreeSidebar>` into `MemoryGraphView` and remove old mounts

**Files:**
- Modify: `src/components/memory-graph/MemoryGraphView.tsx`

- [ ] **Step 1: Re-read `MemoryGraphView.tsx`**

The current file is 596 lines. Important regions:
- Lines 1–30: imports
- Lines 153–166: `<MemoryDetailPanel>` extras (`activeConversation`, `activeMessages`, `userName`, `userAvatarId`, `detailExtras`)
- Lines 376–389: `handleNodeSelect`
- Lines 554–567: panel mounts (`<MemoryLegend>`, `<ConversationSummaryPanel>`, `<MemoryDetailPanel>`)

- [ ] **Step 2: Replace imports**

Use `Edit` on `MemoryGraphView.tsx`. Remove these imports (lines 18, 19, 21, 23, 25, 26):

```ts
import { buildDetailContext } from "./memoryDetailContext";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import type { ChatMessage } from "../../types/chat.js";

const EMPTY_DETAIL_MESSAGES: ChatMessage[] = [];
// ...
import { ConversationSummaryPanel } from "./ConversationSummaryPanel";
import { MemoryDetailPanel } from "./MemoryDetailPanel";
```

Add this import after the `MemoryLegend` import:

```ts
import { ContextTreeSidebar } from "./ContextTreeSidebar";
```

- [ ] **Step 3: Remove the detail-panel extras block**

Use `Edit` to remove lines 153–166 entirely (the `// ── Extended context for the detail panel ──` block, including `activeConversation`, `activeMessages`, `userName`, `userAvatarId`, `detailExtras`).

- [ ] **Step 4: Replace the panel mounts**

Replace this block (lines 554–576):

```tsx
      <MemoryLegend />

      {stats && messages.length > 0 && (
        <ConversationSummaryPanel
          stats={stats}
          nodes={graphData.nodes}
          selectedNodeId={selectedNodeId}
          onNodeSelect={handleNodeSelect}
        />
      )}

      {selectedNode && (
        <MemoryDetailPanel node={selectedNode} onClose={fitAll} {...detailExtras} />
      )}

      {!selectedNode && selectedLink && (
        <MemoryLinkDetailPanel
          link={selectedLink}
          sourceNode={selectedLinkSource}
          targetNode={selectedLinkTarget}
          onClose={() => setSelectedLinkKey(null)}
        />
      )}
```

with:

```tsx
      <MemoryLegend />

      <ContextTreeSidebar
        nodes={graphData.nodes}
        links={graphData.links}
        selectedNodeId={selectedNodeId}
        onNodeSelect={handleNodeSelect}
      />

      {!selectedNode && selectedLink && (
        <MemoryLinkDetailPanel
          link={selectedLink}
          sourceNode={selectedLinkSource}
          targetNode={selectedLinkTarget}
          onClose={() => setSelectedLinkKey(null)}
        />
      )}
```

Keep `selectedNode` available — it's still used by the `selectedLink` guard (`!selectedNode && selectedLink`). It comes from `useMemoryGraphCamera` already destructured at line 117 — do not remove it.

- [ ] **Step 5: Typecheck**

Run: `cd src && bun run typecheck`
Expected: no errors. If TypeScript complains that an import is unused, remove it.

- [ ] **Step 6: Run all memory-graph tests**

Run: `cd src && bun test src/components/memory-graph src/hooks/__tests__/system/useChronologicalTree.test.ts`
Expected: PASS — all suites green.

- [ ] **Step 7: Manual UI verification**

Run: `bun run dev` (foreground). Open the app, start or open an existing conversation, switch to the Memory → Graph view.

Verify:
1. The top-left sidebar renders with a trunk + branch lines, one row per node.
2. The right side of the canvas is empty (no `<MemoryDetailPanel>`).
3. Clicking a node in the 3D scene expands the matching row in the sidebar inline, with a body, meta footer, and a "Connections" sub-tree.
4. Clicking a row in the sidebar moves the 3D camera and expands inline.
5. Clicking a connection sub-row navigates selection to that node.
6. Re-clicking the selected row's header (or the 3D background) collapses + deselects.
7. The trunk geometry matches Settings KB sections at the same zoom level.

Stop the dev server (Ctrl+C).

- [ ] **Step 8: Commit**

```bash
git add src/components/memory-graph/MemoryGraphView.tsx
git commit -m "feat(memory-graph): mount ContextTreeSidebar; remove split panels"
```

---

### Task 8: Delete obsolete host wrappers

**Files:**
- Delete: `src/components/memory-graph/MemoryDetailPanel.tsx`
- Delete: `src/components/memory-graph/memoryDetailContext.tsx`
- Delete: `src/components/memory-graph/ConversationSummaryPanel.tsx`

- [ ] **Step 1: Verify no other consumers**

Run: `grep -rn "from \"./MemoryDetailPanel\"\|from \"./ConversationSummaryPanel\"\|from \"./memoryDetailContext\"" src/ 2>/dev/null`
Expected: no matches (Task 7 already removed all imports).

Run: `grep -rn "MemoryDetailPanel\|ConversationSummaryPanel\|memoryDetailContext" src/components src/hooks src/stores src/services --include="*.tsx" --include="*.ts" 2>/dev/null | grep -v "node_modules\|/__tests__/\|@bonobo/ui\|\.test\."`
Expected: only references inside the three files we're about to delete (or zero matches).

- [ ] **Step 2: Delete the files**

```bash
rm src/components/memory-graph/MemoryDetailPanel.tsx
rm src/components/memory-graph/memoryDetailContext.tsx
rm src/components/memory-graph/ConversationSummaryPanel.tsx
```

- [ ] **Step 3: Typecheck**

Run: `cd src && bun run typecheck`
Expected: no errors. If TypeScript complains, an unrelated file still imports a deleted module — search again and remove the import.

- [ ] **Step 4: Run full memory-graph + hooks tests**

Run: `cd src && bun test src/components/memory-graph src/hooks/__tests__/system/useChronologicalTree.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A src/components/memory-graph
git commit -m "chore(memory-graph): delete obsolete MemoryDetailPanel / ConversationSummaryPanel wrappers"
```

---

### Task 9: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Locate the 3D Memory Graph paragraph**

Run: `grep -n "3D Memory Graph\|ConversationSummaryPanel\|MemoryDetailPanel\|MemorySummaryStats\|MemoryStatsOverlay" CLAUDE.md`
Expected: line numbers for the existing paragraph and version-floor notes.

- [ ] **Step 2: Rewrite the "3D Memory Graph" bullet**

Find the bullet that starts with `**3D Memory Graph** (`src/components/memory-graph/`)` and replaces its content. The new text:

```markdown
- **3D Memory Graph** (`src/components/memory-graph/`): react-force-graph-3d + Three.js. Data fetch via `useMemoryGraphData` (`POST /api/system/memory-graph`); per-frame scale-in animation via `useNodeAnimation` (driven by `onEngineTick`); selection/hover ring opacity + core emissive animated by `useNodeHighlight` (independent rAF loop, runs after the d3 sim cools); pure Three.js geometry/materials in `memoryGraphRenderers.ts` (each node group carries `userData.highlight = { core, selectionRing, hoverRing, baseEmissive }` for the highlight loop to lerp). Camera lives in `useMemoryGraphCamera` + `memoryGraphStore` (Zustand + `persist`, key `bonobo.memory-graph.v1`): click a node → camera tweens in front of it and TrackballControls' orbit pivot moves to the node so subsequent drags rotate around it; first open of a conversation auto-zooms to the seed (lowest-`messageIndex` user node) on `onEngineStop`; selection + camera survive Map↔Memory toggles AND page reloads (per latest conversation). The context sidebar (`<ContextTreeSidebar>`, host-side, top-left of the canvas, ~380px wide, full canvas height) replaces the previous `<ConversationSummaryPanel>` + `<MemoryDetailPanel>` split: it renders a pure chronological flat tree of every graph node (via `useChronologicalTree`) using the same trunk+branch CSS pattern as Settings (`ConfigSection`/`TreeServiceRow`), with the trunk/branch geometry vars lifted into shared `src/styles/treeBranchVars.module.css`. Selection IS expansion — the row whose node id matches `useMemoryGraphCamera.selectedNodeId` is the only expanded row, rendering body (`<ChatStyleMessageBody>` for chat, monospace for tool/memory, memory body lazy-loaded via `useMemoryBody` against `GET /api/system/memory/:id`), a dim meta footer, and a nested "Connections" sub-tree (prev/next sequence neighbors for chat, top 5 similarity neighbors for memory). Tree row clicks call the same shared `handleNodeSelect` the 3D `onNodeClick` uses (focus camera + emit `scrollToMessage`); the selected row auto-scrolls into view. Layout forces: `forceManyBody` charge -600, `forceCollide` with type-aware padding, soft `forceX/Y/Z(0, 0.05)` to keep the cluster centered in the grid cube, `forceLink` with type-dependent distance/strength (`sequence` 80, `similarity` 150, `memory-link` 250). Memory-link rendering: thicker cyan line (~3× similarity width) with 3 directional particles. A `.cameraOverlay` loader covers the canvas until `cameraReady` flips.
```

Use `Edit` on a unique substring of the current paragraph (e.g. the part that says `<ConversationSummaryPanel>` overlays the **top-left**`) so the edit targets the right paragraph.

- [ ] **Step 3: Update the version floor paragraph**

Find the paragraph that starts with `**Version floor**:` in the `@bonobo/ui` section. Replace any mention of `<MemoryStatsOverlay>` / `<MemorySummaryStats>` / `<ConversationSummaryPanel>` / `<MemoryDetailPanel>` being the host's primary context surfaces — they are no longer mounted by the host. Keep the version-floor language for `<ChatStyleMessageBody>` (`>=1.5.0`), since the new sidebar uses it.

Concretely, replace any sentence like `Subsumes \`>=1.5.0\` (\`<MemoryDetailPanel>\` v2 props…)` with a shorter form: `Subsumes \`>=1.5.0\` (\`<ChatStyleMessageBody>\` used by the new context sidebar), \`>=1.3.2\` (graph timing constants), and \`>=1.0.0\` (\`--bonobo-*\` token requirement).`

The "removed in 1.7.0" sentence about `<MemoryStatsOverlay>` may stay as a historical note; add: "The library's `<MemoryDetailPanel>`, `<ConversationSummaryPanel>`, and `<MemorySummaryStats>` are no longer mounted by the host as of 2026-05-14; they may be removed from the library in a future major."

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(claude.md): describe ContextTreeSidebar; remove split-panel references"
```

---

### Task 10: Final verification

**Files:** none modified.

- [ ] **Step 1: Run full test suites**

Run: `cd src && bun run typecheck`
Expected: no errors.

Run: `cd src && bun test`
Expected: all suites green. If a snapshot test fails because UI markup changed, inspect the snapshot diff — the panel structure is intentionally different — and update if and only if the diff matches the spec.

Run: `cd server && bun run typecheck && bun test`
Expected: no errors / all green (no server-side changes were made; this is a regression check).

- [ ] **Step 2: Manual end-to-end smoke**

Run: `bun run dev` (foreground). Walk through this checklist:

1. Open an existing conversation with at least 6 turns and 2+ memories. Switch to Memory → Graph view.
2. Verify the sidebar renders flat with all nodes as siblings; user/assistant/tool nodes appear in `messageIndex` order; memories appear right after their parent assistant turn.
3. Click any 3D node — the sidebar row expands inline, the 3D camera focuses, and the chat panel scrolls to the matching turn (for nodes with `messageIndex`).
4. Click a tree row — same coordination.
5. Click a "Connections" sub-row in an expanded row — selection moves to that neighbor; old expansion collapses; new row scrolls into view.
6. Click the selected row's header again — collapses + deselects + camera fits all.
7. Click the 3D background — collapses + deselects.
8. Open a fresh conversation in another tab — sidebar geometry matches Settings KB sections at the same DPR.
9. Toggle between Map (2D) and Graph (3D) — sidebar appears only on the 3D side; 2D `<KMapDetailSheet>` is unchanged.

If any step fails, fix and re-run.

- [ ] **Step 3: Run linters**

Run: `cd src && bun run lint:css`
Expected: warnings within the existing baseline; 0 errors.

- [ ] **Step 4: Mark plan complete**

No commit needed unless lint or test fixes were required. If they were, commit those with `chore: post-implementation cleanup`.

---

## Out of scope (do not implement)

- Marking `@bonobo/ui` library exports `@deprecated` and shipping a 1.7.0 release. That is a follow-up PR in the `@bonobo/ui` repo; this plan only removes the host consumers.
- 2D Knowledge Map (`<KMapDetailSheet>` / `<KMapDetailPanel>`) — untouched.
- Tree filtering, search, drag-resize, persisted-geometry, multi-select.
- Telemetry on sidebar interactions.

## Open variables left to the implementer

- Exact tabler icon for each node type — substitutions are fine if `IconUser`, `IconRobot`, `IconTool`, `IconBrain`, `IconTerminal2` aren't available or read poorly at 12px.
- The exact CSS color tokens for chip border / hover state — match Settings KB rows by eye and stay within the `var(--bonobo-*)` token system.
- Whether to add `MemoryGraphView.tsx`'s now-unused imports for `useConversationStore`/`useSettingsStore` back if any other line in the file still references them. Verify with `grep` before deleting.
