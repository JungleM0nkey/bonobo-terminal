// src/components/memory-graph/__tests__/ContextTreeMemoryGroup.test.tsx
import { describe, it, expect } from "bun:test";
import { renderToString } from "react-dom/server";
import { ContextTreeMemoryGroup } from "../ContextTreeMemoryGroup";
import type { MemoryGroupItem, TreeRow } from "../../../hooks/system/useChronologicalTree";
import type { MemoryGraphNode } from "../memoryGraphData";

function memNode(id: string, score?: number, label = id): MemoryGraphNode {
  return {
    id,
    type: "memory",
    label,
    fullContent: "",
    tokens: 0,
    relevance: 0,
    kept: true,
    groupIndex: 0,
    pointId: id,
    score,
  } as unknown as MemoryGraphNode;
}

function row(node: MemoryGraphNode, unlinked = false): TreeRow {
  return { node, orderKey: 1.5, unlinked, trimmed: false };
}

function group(opts: Partial<MemoryGroupItem> = {}): MemoryGroupItem {
  return {
    kind: "memory-group",
    groupId: "a1",
    parentId: "a1",
    memories: [row(memNode("m1", 0.5)), row(memNode("m2", 0.8))],
    topScore: 0.8,
    orderKey: 1.5,
    trimmed: false,
    ...opts,
  };
}

describe("<ContextTreeMemoryGroup>", () => {
  it("renders 'Memories (N)' label and the top-score chip in the collapsed header", () => {
    const html = renderToString(
      <ContextTreeMemoryGroup
        group={group()}
        open={false}
        onToggle={() => {}}
        selectedNodeId={null}
        onSelect={() => {}}
        allNodes={[]}
        allLinks={[]}
      />,
    );
    expect(html).toContain("Memories (2)");
    expect(html).toContain("0.80");
  });

  it("omits the score chip when topScore is null", () => {
    const html = renderToString(
      <ContextTreeMemoryGroup
        group={group({ topScore: null, memories: [row(memNode("m1"))] })}
        open={false}
        onToggle={() => {}}
        selectedNodeId={null}
        onSelect={() => {}}
        allNodes={[]}
        allLinks={[]}
      />,
    );
    expect(html).toContain("Memories (1)");
    // No "0." prefixed scores anywhere in the row.
    expect(html).not.toMatch(/0\.\d{2}/);
  });

  it("renders the 'Unlinked memories' label when parentId is null", () => {
    const html = renderToString(
      <ContextTreeMemoryGroup
        group={group({ parentId: null, groupId: "__unlinked__", topScore: null, memories: [row(memNode("m1"), true)] })}
        open={false}
        onToggle={() => {}}
        selectedNodeId={null}
        onSelect={() => {}}
        allNodes={[]}
        allLinks={[]}
      />,
    );
    expect(html).toContain("Unlinked memories (1)");
  });

  it("hides member rows when open is false", () => {
    const html = renderToString(
      <ContextTreeMemoryGroup
        group={group({ memories: [row(memNode("m1", 0.5, "HIDDEN_LABEL_X"))] })}
        open={false}
        onToggle={() => {}}
        selectedNodeId={null}
        onSelect={() => {}}
        allNodes={[]}
        allLinks={[]}
      />,
    );
    expect(html).not.toContain("HIDDEN_LABEL_X");
  });

  it("renders member rows when open is true", () => {
    const html = renderToString(
      <ContextTreeMemoryGroup
        group={group({ memories: [row(memNode("m1", 0.5, "VISIBLE_LABEL_Y"))] })}
        open={true}
        onToggle={() => {}}
        selectedNodeId={null}
        onSelect={() => {}}
        allNodes={[]}
        allLinks={[]}
      />,
    );
    expect(html).toContain("VISIBLE_LABEL_Y");
  });

  it("sets aria-expanded on the toggle button to mirror open state", () => {
    const closed = renderToString(
      <ContextTreeMemoryGroup
        group={group()}
        open={false}
        onToggle={() => {}}
        selectedNodeId={null}
        onSelect={() => {}}
        allNodes={[]}
        allLinks={[]}
      />,
    );
    const opened = renderToString(
      <ContextTreeMemoryGroup
        group={group()}
        open={true}
        onToggle={() => {}}
        selectedNodeId={null}
        onSelect={() => {}}
        allNodes={[]}
        allLinks={[]}
      />,
    );
    expect(closed).toContain('aria-expanded="false"');
    expect(opened).toContain('aria-expanded="true"');
  });
});
