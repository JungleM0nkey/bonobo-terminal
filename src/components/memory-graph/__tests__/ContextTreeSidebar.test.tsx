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
