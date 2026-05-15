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

  it("marks the row as trimmed when row.trimmed is true", () => {
    const r = row({ id: "u1", type: "user", label: "old turn" }, { trimmed: true });
    const html = renderToString(
      <ContextTreeRow row={r} expanded={false} onSelect={() => {}} allNodes={[r.node]} allLinks={[]} />,
    );
    expect(html).toContain('data-trimmed="true"');
  });

  it("shows an 'unlinked' chip for orphan memory rows", () => {
    const r = row({ id: "m1", type: "memory", label: "orphan" }, { unlinked: true });
    const html = renderToString(
      <ContextTreeRow row={r} expanded={false} onSelect={() => {}} allNodes={[r.node]} allLinks={[]} />,
    );
    expect(html.toLowerCase()).toContain("unlinked");
    expect(html).toContain('data-unlinked="true"');
  });

  it("renders human-readable duration instead of raw ms", () => {
    const r = row({ id: "a1", type: "assistant", label: "answer", generationMs: 1234 });
    const html = renderToString(
      <ContextTreeRow row={r} expanded={false} onSelect={() => {}} allNodes={[r.node]} allLinks={[]} />,
    );
    expect(html).toContain("1.2s");
    expect(html).not.toContain("1234ms");
  });

  it("surfaces model + tokens + t/s in the expanded footer", () => {
    const r = row({
      id: "a1",
      type: "assistant",
      label: "answer",
      fullContent: "body",
      generationMs: 5000,
      stepCount: 2,
      // Extra fields pass through MemoryGraphNode's open index.
      model: "qwen3.5-9b",
      modelAvatarAuthor: "Qwen",
      tokensTotal: 1234,
      tokensPerSec: 42.7,
    } as Partial<MemoryGraphNode> & Pick<MemoryGraphNode, "id" | "type">);
    // React server-side renders adjacent text nodes with <!-- --> markers
    // between them; strip those so substring checks are stable.
    const html = renderToString(
      <ContextTreeRow row={r} expanded={true} onSelect={() => {}} allNodes={[r.node]} allLinks={[]} />,
    ).replace(/<!--[\s\S]*?-->/g, "");
    expect(html).toContain("qwen3.5-9b");
    expect(html).toContain("5.0s");
    expect(html).toContain("2 steps");
    expect(html).toContain("1.2k tok");
    expect(html).toContain("42.7 t/s");
  });
});
