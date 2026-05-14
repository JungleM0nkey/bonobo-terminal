// src/hooks/system/useChronologicalTree.ts
/**
 * Builds the flat chronological tree consumed by `<ContextTreeSidebar>`.
 * Pure util — despite the `use` prefix it does not hook into React state.
 * Memoize at the call site if needed.
 *
 * Output is a `TreeItem[]`: each item is either a chronological chat
 * node (`kind: "node"`) or a collapsed memory group (`kind: "memory-group"`)
 * that aggregates all memories linked to a single assistant turn (or all
 * orphan memories, under a single `__unlinked__` group at the tail).
 *
 * Ordering:
 *   1. user / assistant / tool nodes: ascending `messageIndex`. Nodes with
 *      no `messageIndex` get -1 so they lead the list.
 *   2. Per-turn memory groups: slot at parent assistant's
 *      `messageIndex` + 0.5 epsilon (immediately after the parent).
 *   3. Unlinked memory group: tails at +Infinity.
 *   4. Tie-break across types: type rank
 *      (user=0, assistant=1, tool=2, memory-group=3, system=4) then id.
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

export interface NodeItem {
  kind: "node";
  row: TreeRow;
  orderKey: number;
}

export interface MemoryGroupItem {
  kind: "memory-group";
  /** Stable id used for open-state keying. */
  groupId: string;
  /** Parent assistant node id; null for the unlinked-orphan group. */
  parentId: string | null;
  /** Memories belonging to this group, pre-sorted by pointId. */
  memories: TreeRow[];
  /** Max numeric `score` across members; null if none has a numeric score. */
  topScore: number | null;
  /** Sort key relative to chronological chat nodes. */
  orderKey: number;
  /** True when every memory member is trimmed (kept === false). */
  trimmed: boolean;
}

export type TreeItem = NodeItem | MemoryGroupItem;

const TYPE_RANK_NODE: Record<MemoryGraphNode["type"], number> = {
  system: 4,
  user: 0,
  assistant: 1,
  tool: 2,
  memory: 3,
};
const MEMORY_GROUP_RANK = 3;

const UNLINKED_GROUP_ID = "__unlinked__";

function endpointId(endpoint: MemoryGraphLink["source"] | MemoryGraphLink["target"]): string {
  if (typeof endpoint === "string") return endpoint;
  if (endpoint && typeof endpoint === "object" && "id" in endpoint) {
    return String((endpoint as { id: unknown }).id);
  }
  return "";
}

function pointIdOf(node: MemoryGraphNode): string {
  return String((node as { pointId?: string }).pointId ?? node.id);
}

function scoreOf(node: MemoryGraphNode): number | null {
  const raw = (node as { score?: unknown }).score;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export function useChronologicalTree(graphData: {
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
}): TreeItem[] {
  const { nodes, links } = graphData;

  const nodeById = new Map<string, MemoryGraphNode>();
  for (const n of nodes) nodeById.set(n.id, n);

  // memoryId -> parent assistant node (first-write wins).
  const memoryParent = new Map<string, MemoryGraphNode>();
  for (const l of links) {
    if (l.type !== "memory-link") continue;
    const src = endpointId(l.source);
    const tgt = endpointId(l.target);
    const a = nodeById.get(src);
    const b = nodeById.get(tgt);
    const memoryNode = a?.type === "memory" ? a : b?.type === "memory" ? b : null;
    const parentNode = a?.type !== "memory" ? a : b?.type !== "memory" ? b : null;
    if (!memoryNode || !parentNode) continue;
    if (parentNode.messageIndex == null) continue;
    if (!memoryParent.has(memoryNode.id)) {
      memoryParent.set(memoryNode.id, parentNode);
    }
  }

  // Bucket memories by parent (or "__unlinked__").
  const groups = new Map<string, MemoryGraphNode[]>();
  const groupParentNode = new Map<string, MemoryGraphNode | null>();
  for (const n of nodes) {
    if (n.type !== "memory") continue;
    const parent = memoryParent.get(n.id) ?? null;
    const groupId = parent ? parent.id : UNLINKED_GROUP_ID;
    let bucket = groups.get(groupId);
    if (!bucket) {
      bucket = [];
      groups.set(groupId, bucket);
      groupParentNode.set(groupId, parent);
    }
    bucket.push(n);
  }

  const items: TreeItem[] = [];

  // Chat / system / tool node items.
  for (const n of nodes) {
    if (n.type === "memory") continue;
    const idx = n.messageIndex == null ? -1 : n.messageIndex;
    items.push({
      kind: "node",
      row: { node: n, orderKey: idx, unlinked: false, trimmed: n.kept === false },
      orderKey: idx,
    });
  }

  // Memory-group items.
  for (const [groupId, mems] of groups) {
    const parent = groupParentNode.get(groupId) ?? null;
    const unlinked = parent === null;
    const parentIdx = parent?.messageIndex;
    const orderKey = unlinked
      ? Number.POSITIVE_INFINITY
      : (parentIdx ?? -1) + 0.5;

    // Stable inner ordering by pointId.
    const sortedMems = [...mems].sort((a, b) => {
      const pa = pointIdOf(a);
      const pb = pointIdOf(b);
      return pa < pb ? -1 : pa > pb ? 1 : 0;
    });

    const memoryRows: TreeRow[] = sortedMems.map((m) => ({
      node: m,
      orderKey,
      unlinked,
      trimmed: m.kept === false,
    }));

    let topScore: number | null = null;
    for (const m of sortedMems) {
      const s = scoreOf(m);
      if (s !== null) topScore = topScore == null ? s : Math.max(topScore, s);
    }

    const trimmed = memoryRows.length > 0 && memoryRows.every((r) => r.trimmed);

    items.push({
      kind: "memory-group",
      groupId,
      parentId: parent?.id ?? null,
      memories: memoryRows,
      topScore,
      orderKey,
      trimmed,
    });
  }

  items.sort((a, b) => {
    if (a.orderKey !== b.orderKey) return a.orderKey - b.orderKey;
    const ra = a.kind === "node" ? TYPE_RANK_NODE[a.row.node.type] : MEMORY_GROUP_RANK;
    const rb = b.kind === "node" ? TYPE_RANK_NODE[b.row.node.type] : MEMORY_GROUP_RANK;
    if (ra !== rb) return ra - rb;
    const aKey = a.kind === "node" ? a.row.node.id : a.groupId;
    const bKey = b.kind === "node" ? b.row.node.id : b.groupId;
    return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
  });

  return items;
}
