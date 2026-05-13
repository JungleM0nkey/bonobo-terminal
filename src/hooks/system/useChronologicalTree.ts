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
