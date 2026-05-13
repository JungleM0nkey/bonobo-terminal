// src/components/memory-graph/__tests__/contextTreeConnections.test.ts
import { describe, it, expect } from "bun:test";
import { deriveConnections } from "../contextTreeConnections.js";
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
