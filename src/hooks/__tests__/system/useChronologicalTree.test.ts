// src/hooks/__tests__/system/useChronologicalTree.test.ts
import { describe, it, expect } from "bun:test";
import { useChronologicalTree, type TreeItem, type MemoryGroupItem } from "../../system/useChronologicalTree";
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

function idOf(item: TreeItem): string {
  return item.kind === "node" ? item.row.node.id : `group(${item.groupId})`;
}

function asGroup(item: TreeItem): MemoryGroupItem {
  if (item.kind !== "memory-group") throw new Error(`expected memory-group, got ${item.kind}`);
  return item;
}

describe("useChronologicalTree", () => {
  it("orders chat nodes by messageIndex ascending", () => {
    const nodes = [
      node({ id: "a2", type: "assistant", messageIndex: 2 }),
      node({ id: "u0", type: "user", messageIndex: 0 }),
      node({ id: "u1", type: "user", messageIndex: 1 }),
    ];
    const items = useChronologicalTree({ nodes, links: [] });
    expect(items.map(idOf)).toEqual(["u0", "u1", "a2"]);
    expect(items.every((i) => i.kind === "node")).toBe(true);
  });

  it("places tool nodes as siblings (not children) of their assistant", () => {
    const nodes = [
      node({ id: "u0", type: "user", messageIndex: 0 }),
      node({ id: "a1", type: "assistant", messageIndex: 1 }),
      node({ id: "t1", type: "tool", messageIndex: 1, groupIndex: 1 }),
    ];
    const items = useChronologicalTree({ nodes, links: [] });
    expect(items.map(idOf)).toEqual(["u0", "a1", "t1"]);
  });

  it("collapses memory nodes linked to an assistant into a single memory-group slotted after that assistant", () => {
    const nodes = [
      node({ id: "u0", type: "user", messageIndex: 0 }),
      node({ id: "a1", type: "assistant", messageIndex: 1 }),
      node({ id: "u2", type: "user", messageIndex: 2 }),
      node({ id: "m_x", type: "memory", pointId: "x" } as MemoryGraphNode),
    ];
    const links = [link("a1", "m_x", "memory-link")];
    const items = useChronologicalTree({ nodes, links });
    expect(items.map(idOf)).toEqual(["u0", "a1", "group(a1)", "u2"]);
    const group = asGroup(items[2]);
    expect(group.parentId).toBe("a1");
    expect(group.memories.map((r) => r.node.id)).toEqual(["m_x"]);
  });

  it("creates a single group per assistant turn that has memories", () => {
    const nodes = [
      node({ id: "u0", type: "user", messageIndex: 0 }),
      node({ id: "a1", type: "assistant", messageIndex: 1 }),
      node({ id: "m1", type: "memory", pointId: "1" } as MemoryGraphNode),
      node({ id: "m2", type: "memory", pointId: "2" } as MemoryGraphNode),
      node({ id: "u2", type: "user", messageIndex: 2 }),
      node({ id: "a3", type: "assistant", messageIndex: 3 }),
      node({ id: "m3", type: "memory", pointId: "3" } as MemoryGraphNode),
    ];
    const links = [
      link("a1", "m1", "memory-link"),
      link("a1", "m2", "memory-link"),
      link("a3", "m3", "memory-link"),
    ];
    const items = useChronologicalTree({ nodes, links });
    expect(items.map(idOf)).toEqual([
      "u0",
      "a1",
      "group(a1)",
      "u2",
      "a3",
      "group(a3)",
    ]);
    const groupA1 = asGroup(items[2]);
    const groupA3 = asGroup(items[5]);
    expect(groupA1.memories.map((r) => r.node.id)).toEqual(["m1", "m2"]);
    expect(groupA3.memories.map((r) => r.node.id)).toEqual(["m3"]);
  });

  it("emits a single trailing unlinked group for orphan memory nodes", () => {
    const nodes = [
      node({ id: "u0", type: "user", messageIndex: 0 }),
      node({ id: "m_a", type: "memory", pointId: "a" } as MemoryGraphNode),
      node({ id: "m_b", type: "memory", pointId: "b" } as MemoryGraphNode),
    ];
    const items = useChronologicalTree({ nodes, links: [] });
    expect(items.map(idOf)).toEqual(["u0", "group(__unlinked__)"]);
    const group = asGroup(items[1]);
    expect(group.parentId).toBeNull();
    expect(group.memories.map((r) => r.node.id)).toEqual(["m_a", "m_b"]);
    expect(group.memories.every((r) => r.unlinked)).toBe(true);
  });

  it("computes topScore as the maximum score of memories in the group", () => {
    const nodes = [
      node({ id: "a0", type: "assistant", messageIndex: 0 }),
      node({ id: "m_lo", type: "memory", pointId: "lo", score: 0.31 } as unknown as MemoryGraphNode),
      node({ id: "m_hi", type: "memory", pointId: "hi", score: 0.87 } as unknown as MemoryGraphNode),
    ];
    const links = [link("a0", "m_lo", "memory-link"), link("a0", "m_hi", "memory-link")];
    const items = useChronologicalTree({ nodes, links });
    const group = asGroup(items.find((i) => i.kind === "memory-group")!);
    expect(group.topScore).toBeCloseTo(0.87, 5);
  });

  it("leaves topScore null when no member has a numeric score", () => {
    const nodes = [
      node({ id: "a0", type: "assistant", messageIndex: 0 }),
      node({ id: "m1", type: "memory", pointId: "1" } as MemoryGraphNode),
    ];
    const links = [link("a0", "m1", "memory-link")];
    const items = useChronologicalTree({ nodes, links });
    const group = asGroup(items.find((i) => i.kind === "memory-group")!);
    expect(group.topScore).toBeNull();
  });

  it("breaks memory-vs-memory ties within a group by pointId", () => {
    const nodes = [
      node({ id: "a0", type: "assistant", messageIndex: 0 }),
      node({ id: "m_b", type: "memory", pointId: "b" } as MemoryGraphNode),
      node({ id: "m_a", type: "memory", pointId: "a" } as MemoryGraphNode),
    ];
    const links = [link("a0", "m_b", "memory-link"), link("a0", "m_a", "memory-link")];
    const items = useChronologicalTree({ nodes, links });
    const group = asGroup(items[1]);
    expect(group.memories.map((r) => r.node.id)).toEqual(["m_a", "m_b"]);
  });

  it("flags kept=false nodes as trimmed (chat nodes)", () => {
    const nodes = [
      node({ id: "u0", type: "user", messageIndex: 0, kept: false }),
      node({ id: "u1", type: "user", messageIndex: 1, kept: true }),
    ];
    const items = useChronologicalTree({ nodes, links: [] });
    const u0 = items[0];
    const u1 = items[1];
    if (u0.kind !== "node" || u1.kind !== "node") throw new Error("expected node items");
    expect(u0.row.trimmed).toBe(true);
    expect(u1.row.trimmed).toBe(false);
  });

  it("marks the group as trimmed when every memory member is trimmed", () => {
    const nodes = [
      node({ id: "a0", type: "assistant", messageIndex: 0 }),
      node({ id: "m1", type: "memory", pointId: "1", kept: false } as MemoryGraphNode),
      node({ id: "m2", type: "memory", pointId: "2", kept: false } as MemoryGraphNode),
    ];
    const links = [link("a0", "m1", "memory-link"), link("a0", "m2", "memory-link")];
    const items = useChronologicalTree({ nodes, links });
    const group = asGroup(items.find((i) => i.kind === "memory-group")!);
    expect(group.trimmed).toBe(true);
  });

  it("returns an empty list for empty input", () => {
    expect(useChronologicalTree({ nodes: [], links: [] })).toEqual([]);
  });
});
