// ---------------------------------------------------------------------------
// Mermaid syntax fixer — repairs single-line diagrams from small LLMs
// ---------------------------------------------------------------------------

/** Fix a mindmap that was generated as a single line. */
function fixMindmap(flat: string): string {
  let rest = flat.replace(/^mindmap\s*/, "");
  const lines: string[] = ["mindmap"];

  const rootMatch = rest.match(/^(root(?:\(\([^)]*\)\)|\([^)]*\)|\[[^\]]*\]))\s*/);
  if (rootMatch) {
    lines.push("  " + rootMatch[1]);
    rest = rest.slice(rootMatch[0].length);
  }

  const tokens = rest.split(/\s+(?=::icon\()|(?<=\))\s+/).flatMap((t) =>
    t
      .split(/\s{2,}/)
      .map((s) => s.trim())
      .filter(Boolean)
  );

  for (const token of tokens) {
    if (token.startsWith("::icon(")) {
      lines[lines.length - 1] += " " + token;
    } else {
      lines.push("    " + token);
    }
  }

  return lines.join("\n");
}

/** Fix a pie chart generated as a single line. */
function fixPie(flat: string): string {
  let result = flat.replace(/^(pie(?:\s+title\s+[^"]*?)?)\s+(?=")/, "$1\n  ");
  result = result.replace(/\s*"([^"]+)"\s*:\s*(\S+)/g, '\n  "$1" : $2');
  return result;
}

/**
 * Attempt to fix single-line mermaid diagrams.
 * Small models (Qwen3.5-9B etc.) sometimes generate valid-looking mermaid
 * content on a single line, which mermaid.js rejects because it needs newlines.
 */
export function fixMermaidBlock(source: string): string {
  const meaningful = source
    .split("\n")
    .filter((l) => l.trim()).length;
  if (meaningful > 3) return source;

  const flat = source
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ");

  if (/^mindmap\b/.test(flat)) return fixMindmap(flat);
  if (/^pie\b/.test(flat)) return fixPie(flat);

  if (/^(graph|flowchart)\b/.test(flat)) {
    return flat
      .replace(/^((?:graph|flowchart)\s+\w+)\s+/, "$1\n  ")
      .replace(/;\s*/g, ";\n  ")
      // Split node chains: `A[label] --> B{label} B --> C[label]`
      // Break before a NEW edge statement: a node ID followed by an arrow.
      // This keeps `A --> B{label}` together but splits before the next `B --> C`.
      .replace(/([\]})>|])\s+(?=\w+\s*(?:-->|---|-\.->|==>|~~>)\s)/g, "$1\n  ")
      .replace(/\s+(subgraph|end)\b/g, "\n  $1");
  }

  if (/^sequenceDiagram\b/.test(flat)) {
    return flat
      .replace(/^(sequenceDiagram)\s+/, "$1\n  ")
      .replace(
        /\s+(participant|actor|Note|loop|end|alt|else|opt|par|critical)\b/g,
        "\n  $1"
      );
  }

  return source;
}

// ---------------------------------------------------------------------------
// Mermaid syntax sanitizer — repairs common errors from small LLMs
// Runs on ALL mermaid blocks (multi-line included), unlike fixMermaidBlock
// which only handles single-line diagrams.
// ---------------------------------------------------------------------------

/** Strip emoji characters from mermaid source (they break the parser).
 *  Covers: Misc Technical (⏸⏩⌛), Geometric Shapes (▶◀), Misc Symbols (⚡☀),
 *  Dingbats (✅✂), Misc Arrows (⭐), Supplemental Symbols, and all extended emoji. */
export function stripEmojis(source: string): string {
  return source.replace(
    /[\u{2300}-\u{25FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{1F300}-\u{1FAFF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu,
    ""
  );
}

/** Fix mixed arrow operators like `A == "label" --> B` → `A -->|label| B` */
export function fixMixedArrows(source: string): string {
  return source.replace(
    /(\w+)\s*==\s*"([^"]*)"\s*-->/g,
    "$1 -->|$2|"
  );
}

/** Replace IPv6 `[::]` sequences that mermaid misparses as node shape brackets.
 *  e.g. `["[::]:5432->5432"]` → `["all-iface:5432->5432"]` */
export function fixBracketSequences(source: string): string {
  return source.replace(/\[::\]/g, "all-iface");
}

/** Valid mermaid diagram types (first keyword on the first non-empty line). */
const VALID_DIAGRAM_TYPES = new Set([
  "flowchart", "graph", "sequenceDiagram", "classDiagram", "stateDiagram",
  "erDiagram", "journey", "gantt", "pie", "quadrantChart", "requirementDiagram",
  "gitGraph", "mindmap", "timeline", "sankey", "xychart", "block",
  "C4Context", "C4Container", "C4Component", "C4Deployment", "kanban",
  "architecture", "packet", "zenuml",
]);

/** Replace `graph` with `flowchart` for better subgraph/direction support.
 *  Also replaces invented diagram types (e.g. `networkDiagram`) with `flowchart TB`. */
export function upgradeGraphToFlowchart(source: string): string {
  // First: graph → flowchart
  let result = source.replace(/^(graph\s+(TB|TD|BT|LR|RL))\b/m, (_, _full, dir) => `flowchart ${dir}`);
  // Then: check if the first non-empty line is JUST a diagram type keyword (possibly with direction)
  // Only replace if the line looks like a standalone type declaration, not a node/edge definition
  const firstLine = result.split("\n").find((l) => l.trim())?.trim() ?? "";
  const firstWord = firstLine.split(/[\s({[]/)[0];
  const looksLikeDiagramType = /^[a-zA-Z][a-zA-Z0-9]*$/.test(firstLine) || /^[a-zA-Z]+\s+(TB|TD|BT|LR|RL)$/.test(firstLine);
  if (firstWord && looksLikeDiagramType && !VALID_DIAGRAM_TYPES.has(firstWord)) {
    result = result.replace(/^.*$/m, "flowchart TB");
  }
  return result;
}

/** Fix subgraph/node ID collisions that cause "would create a cycle" errors.
 *  e.g. `subgraph "Internet"\n  Internet((Internet))` → renames node to `Internet_node`. */
export function fixSubgraphNodeCollisions(source: string): string {
  const lines = source.split("\n");
  // Collect subgraph IDs (both quoted and unquoted forms)
  const subgraphIds = new Set<string>();
  for (const line of lines) {
    const m = line.match(/^\s*subgraph\s+"?([^"[\]({}\s]+)"?/);
    if (m) subgraphIds.add(m[1]);
  }
  if (subgraphIds.size === 0) return source;

  // Find and rename node definitions and references that match a subgraph ID
  let result = source;
  for (const id of subgraphIds) {
    // Match node definitions: `Internet((Internet))` or `Internet["label"]` etc.
    // But NOT the `subgraph` line itself
    const nodeDefRe = new RegExp(
      `(^|(?<=\\s))${id}(?=\\s*[([{<|"\\n]|\\s*-->|\\s*-\\.->|\\s*===|\\s*---|\\s*$)`,
      "gm"
    );
    const newId = `${id}_node`;
    result = result.replace(nodeDefRe, (match, prefix, offset) => {
      // Don't rename the subgraph declaration itself
      const lineStart = result.lastIndexOf("\n", offset) + 1;
      const lineText = result.slice(lineStart, offset + match.length + 50);
      if (/^\s*subgraph\b/.test(lineText)) return match;
      return `${prefix}${newId}`;
    });
  }
  return result;
}

/** Ensure `style` directives with light fill colors get dark text.
 *  LLMs generate pastel fills like `fill:#f9f` that are invisible with our
 *  dark theme's light text. If the fill hex is "light" (perceived luminance > 0.5),
 *  inject `color:#1e1e2e` so labels remain readable. */
export function fixStyleTextContrast(source: string): string {
  return source.replace(
    /^(\s*style\s+\S+\s+.*)$/gm,
    (line) => {
      // Already has explicit color → don't override
      if (/\bcolor:/.test(line)) return line;
      // Extract fill hex
      const fillMatch = line.match(/fill:(#[0-9a-fA-F]{3,6})\b/);
      if (!fillMatch) return line;
      const hex = fillMatch[1];
      if (isLightColor(hex)) {
        return line + ",color:#1e1e2e";
      }
      return line;
    }
  );
}

/** Returns true if a hex color has perceived luminance > 0.5 (i.e. "light"). */
function isLightColor(hex: string): boolean {
  let r: number, g: number, b: number;
  const h = hex.replace("#", "");
  if (h.length === 3) {
    r = parseInt(h[0] + h[0], 16);
    g = parseInt(h[1] + h[1], 16);
    b = parseInt(h[2] + h[2], 16);
  } else {
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
  }
  // Relative luminance (simplified sRGB)
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.55;
}

/** Full sanitizer pipeline for mermaid blocks. */
export function sanitizeMermaid(source: string): string {
  let result = source;
  result = stripEmojis(result);
  result = fixMixedArrows(result);
  result = fixBracketSequences(result);
  result = upgradeGraphToFlowchart(result);
  result = fixSubgraphNodeCollisions(result);
  result = fixStyleTextContrast(result);
  // Clean up double-spaces left by emoji stripping, but preserve leading indentation
  result = result.replace(/(?<=\S)  +/g, " ");
  // Clean up leading space inside quoted node labels: `[" text"]` → `["text"]`
  result = result.replace(/\["\s+/g, '["');
  return result;
}

/** Preprocess markdown content to fix malformed mermaid blocks before rendering. */
export function preprocessMermaid(content: string): string {
  return content.replace(
    /```mermaid\n([\s\S]*?)```/g,
    (_match, body: string) =>
      "```mermaid\n" + sanitizeMermaid(fixMermaidBlock(body)) + "```"
  );
}
