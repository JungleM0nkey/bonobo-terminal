// src/components/memory-graph/__tests__/ContextTreeSidebar.test.tsx
import { describe, it, expect } from "bun:test";
import { renderToString } from "react-dom/server";
import { ContextTreeSidebar } from "../ContextTreeSidebar";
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

function link(source: string, target: string, type: MemoryGraphLink["type"], similarity = 0.5): MemoryGraphLink {
  return { source, target, similarity, type };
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
    expect(html).toContain("SECOND_BODY");
    expect(html).not.toContain("FIRST_BODY");
  });

  it("renders nothing when nodes is empty even with stale selectedNodeId", () => {
    const html = renderToString(
      <ContextTreeSidebar nodes={[]} links={[]} selectedNodeId="ghost" onNodeSelect={() => {}} />,
    );
    expect(html).toBe("");
  });

  it("collapses memories into a single 'Memories (N)' group row instead of inlining them", () => {
    const nodes = [
      n({ id: "u0", type: "user", messageIndex: 0 }),
      n({ id: "a1", type: "assistant", messageIndex: 1 }),
      n({ id: "m1", type: "memory", pointId: "1", label: "INDIVIDUAL_MEM_LABEL" } as MemoryGraphNode),
      n({ id: "m2", type: "memory", pointId: "2" } as MemoryGraphNode),
    ];
    const links = [link("a1", "m1", "memory-link"), link("a1", "m2", "memory-link")];
    const html = renderToString(
      <ContextTreeSidebar nodes={nodes} links={links} selectedNodeId={null} onNodeSelect={() => {}} />,
    );
    expect(html).toContain("Memories (2)");
    // Individual memory labels are hidden while the group is closed.
    expect(html).not.toContain("INDIVIDUAL_MEM_LABEL");
  });

  it("auto-opens the group when one of its memories is selected", () => {
    const nodes = [
      n({ id: "a1", type: "assistant", messageIndex: 1 }),
      n({ id: "m1", type: "memory", pointId: "1", label: "REVEAL_ME", fullContent: "REVEAL_BODY" } as MemoryGraphNode),
    ];
    const links = [link("a1", "m1", "memory-link")];
    const html = renderToString(
      <ContextTreeSidebar nodes={nodes} links={links} selectedNodeId="m1" onNodeSelect={() => {}} />,
    );
    expect(html).toContain("REVEAL_ME");
  });
});
