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
