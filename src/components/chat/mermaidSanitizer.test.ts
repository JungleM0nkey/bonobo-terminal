import { describe, test, expect } from "bun:test";
import {
  stripEmojis,
  fixMixedArrows,
  fixBracketSequences,
  upgradeGraphToFlowchart,
  sanitizeMermaid,
  fixMermaidBlock,
  preprocessMermaid,
} from "./mermaidSanitizer";

// ---------------------------------------------------------------------------
// P0: Emoji stripping
// ---------------------------------------------------------------------------

describe("stripEmojis", () => {
  test("strips green circle U+1F7E2", () => {
    expect(stripEmojis("🟢 server")).toBe(" server");
  });

  test("strips pause U+23F8", () => {
    expect(stripEmojis("⏸ paused")).toBe(" paused");
  });

  test("strips pause with variation selector U+23F8+FE0F", () => {
    const result = stripEmojis("⏸️ paused");
    expect(result).not.toContain("⏸");
  });

  test("strips check mark U+2705", () => {
    expect(stripEmojis("✅ done")).toBe(" done");
  });

  test("strips lightning U+26A1", () => {
    expect(stripEmojis("⚡ fast")).toBe(" fast");
  });

  test("strips star U+2B50", () => {
    expect(stripEmojis("⭐ star")).toBe(" star");
  });

  test("preserves normal text", () => {
    expect(stripEmojis("Hello World 123 <br/>")).toBe("Hello World 123 <br/>");
  });

  test("preserves pipe characters and brackets", () => {
    expect(stripEmojis('A -->|label| B["text"]')).toBe('A -->|label| B["text"]');
  });

  test("strips emoji in mermaid node label", () => {
    expect(stripEmojis('POSTGRES["🟢 spacebar-postgres"]')).toBe('POSTGRES[" spacebar-postgres"]');
  });
});

// ---------------------------------------------------------------------------
// P0: Mixed arrow operators
// ---------------------------------------------------------------------------

describe("fixMixedArrows", () => {
  test("fixes BIGBOX == eth1 --> ETH1", () => {
    expect(fixMixedArrows('BIGBOX == "eth1" --> ETH1')).toBe("BIGBOX -->|eth1| ETH1");
  });

  test("does not touch normal arrows", () => {
    expect(fixMixedArrows("A --> B")).toBe("A --> B");
  });

  test("does not touch thick arrows", () => {
    expect(fixMixedArrows("A ==> B")).toBe("A ==> B");
  });

  test("does not touch dotted arrows", () => {
    expect(fixMixedArrows("A -.-> B")).toBe("A -.-> B");
  });

  test("fixes multiple occurrences", () => {
    const input = 'A == "x" --> B\n    C == "y" --> D';
    const expected = "A -->|x| B\n    C -->|y| D";
    expect(fixMixedArrows(input)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// P0: IPv6 bracket sequences
// ---------------------------------------------------------------------------

describe("fixBracketSequences", () => {
  test('fixes ["[::]:5432->5432"]', () => {
    expect(fixBracketSequences('["[::]:5432->5432"]')).toBe('["all-iface:5432->5432"]');
  });

  test("fixes bare [::]", () => {
    expect(fixBracketSequences("[::]")).toBe("all-iface");
  });

  test("fixes multiple occurrences", () => {
    expect(fixBracketSequences("[::] and [::]")).toBe("all-iface and all-iface");
  });

  test("does not touch normal brackets", () => {
    expect(fixBracketSequences('A["text"]')).toBe('A["text"]');
  });

  test("does not touch single colons in brackets", () => {
    expect(fixBracketSequences("[:]")).toBe("[:]");
  });
});

// ---------------------------------------------------------------------------
// P1: graph → flowchart upgrade
// ---------------------------------------------------------------------------

describe("upgradeGraphToFlowchart", () => {
  test("graph TB → flowchart TB", () => {
    expect(upgradeGraphToFlowchart("graph TB\n    A --> B")).toStartWith("flowchart TB");
  });

  test("graph LR → flowchart LR", () => {
    expect(upgradeGraphToFlowchart("graph LR")).toStartWith("flowchart LR");
  });

  test("graph TD → flowchart TD", () => {
    expect(upgradeGraphToFlowchart("graph TD")).toStartWith("flowchart TD");
  });

  test("graph BT → flowchart BT", () => {
    expect(upgradeGraphToFlowchart("graph BT")).toStartWith("flowchart BT");
  });

  test("graph RL → flowchart RL", () => {
    expect(upgradeGraphToFlowchart("graph RL")).toStartWith("flowchart RL");
  });

  test("does not touch flowchart keyword", () => {
    expect(upgradeGraphToFlowchart("flowchart LR")).toBe("flowchart LR");
  });

  test("replaces invented diagram types with flowchart TB", () => {
    const input = 'networkDiagram\n    subgraph "Local Network"\n        A --> B\n    end';
    const result = upgradeGraphToFlowchart(input);
    expect(result).toStartWith("flowchart TB");
    expect(result).toContain("subgraph");
  });

  test("replaces architectureDiagram with flowchart TB", () => {
    expect(upgradeGraphToFlowchart("architectureDiagram\n    A --> B")).toStartWith("flowchart TB");
  });

  test("does not touch valid diagram types", () => {
    expect(upgradeGraphToFlowchart("sequenceDiagram\n    A->>B: hello")).toStartWith("sequenceDiagram");
    expect(upgradeGraphToFlowchart("pie\n    title Test")).toStartWith("pie");
    expect(upgradeGraphToFlowchart("erDiagram\n    A ||--o{ B : has")).toStartWith("erDiagram");
    expect(upgradeGraphToFlowchart("mindmap\n    root")).toStartWith("mindmap");
  });

  test("does not touch indented graph (mid-line)", () => {
    expect(upgradeGraphToFlowchart("  graph TB")).toBe("  graph TB");
  });

  test("preserves content after first line", () => {
    const input = "graph TB\n    A --> B\n    subgraph test\n    end";
    const result = upgradeGraphToFlowchart(input);
    expect(result).toContain("A --> B");
    expect(result).toContain("subgraph test");
  });
});

// ---------------------------------------------------------------------------
// Full sanitizer pipeline
// ---------------------------------------------------------------------------

describe("sanitizeMermaid", () => {
  test("preserves leading indentation", () => {
    const input = "flowchart TB\n    subgraph test\n        A --> B\n    end";
    const result = sanitizeMermaid(input);
    expect(result).toContain("    subgraph");
    expect(result).toContain("        A -->");
  });

  test("cleans up space inside node labels after emoji strip", () => {
    expect(sanitizeMermaid('POSTGRES["🟢 server"]')).toContain('["server"]');
  });

  test("does not add space inside normal labels", () => {
    expect(sanitizeMermaid('A["server"]')).toContain('["server"]');
  });

  test("applies full pipeline on dump block 2", () => {
    const input = `graph TB
    subgraph "Running Containers"
        direction TB
        POSTGRES["🟢 spacebar-postgres<br/>postgres:15-alpine"]
        OPEN_WEBUI["⏸️ open-webui<br/>ghcr.io/open-webui/open-webui:cuda"]
    end
    subgraph "Exposed Services"
        POSTGRES_PORT6["[::]:5432->5432"]
    end
    BIGBOX == "eth1" --> ETH1`;

    const result = sanitizeMermaid(input);

    // P0 checks
    expect(result).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    expect(result).not.toMatch(/[\u{2300}-\u{25FF}]/u);
    expect(result).not.toContain("[::]");
    expect(result).not.toContain('== "');

    // P1 checks
    expect(result).toStartWith("flowchart TB");

    // Structure preserved
    expect(result).toContain("direction TB");
    expect(result).toContain("    subgraph");
    expect(result).toContain("BIGBOX -->|eth1| ETH1");
    expect(result).toContain("all-iface:5432->5432");
  });
});

// ---------------------------------------------------------------------------
// Single-line fixer (pre-existing)
// ---------------------------------------------------------------------------

describe("fixMermaidBlock", () => {
  test("passes through multi-line diagrams unchanged", () => {
    const input = "flowchart TB\n    A --> B\n    B --> C\n    C --> D";
    expect(fixMermaidBlock(input)).toBe(input);
  });

  test("fixes single-line flowchart", () => {
    const result = fixMermaidBlock("graph LR A --> B; B --> C");
    expect(result).toContain("\n");
    expect(result).toContain("graph LR");
  });

  test("fixes single-line pie chart", () => {
    const result = fixMermaidBlock('pie "A" : 30 "B" : 70');
    expect(result).toContain("\n");
  });
});

// ---------------------------------------------------------------------------
// Full preprocessMermaid (markdown integration)
// ---------------------------------------------------------------------------

describe("preprocessMermaid", () => {
  test("processes mermaid blocks within markdown", () => {
    const md = 'Some text\n\n```mermaid\ngraph TB\n    A == "x" --> B\n```\n\nMore text';
    const result = preprocessMermaid(md);
    expect(result).toContain("flowchart TB");
    expect(result).toContain("-->|x|");
    expect(result).toContain("Some text");
    expect(result).toContain("More text");
  });

  test("processes multiple mermaid blocks", () => {
    const md = '```mermaid\ngraph TB\n    A --> B\n```\n\n```mermaid\ngraph LR\n    C --> D\n```';
    const result = preprocessMermaid(md);
    expect(result).toContain("flowchart TB");
    expect(result).toContain("flowchart LR");
  });

  test("leaves non-mermaid code blocks alone", () => {
    const md = "```javascript\nconst x = 1;\n```";
    expect(preprocessMermaid(md)).toBe(md);
  });

  test("leaves text without code blocks alone", () => {
    const md = "Just some text with no diagrams";
    expect(preprocessMermaid(md)).toBe(md);
  });
});
