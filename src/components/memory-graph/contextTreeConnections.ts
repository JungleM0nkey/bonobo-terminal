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
