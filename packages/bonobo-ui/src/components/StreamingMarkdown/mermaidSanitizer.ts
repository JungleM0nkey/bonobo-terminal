// ---------------------------------------------------------------------------
// Mermaid syntax fixer + sanitizer for LLM-generated diagrams
// ---------------------------------------------------------------------------

function fixMindmap(flat: string): string {
  let rest = flat.replace(/^mindmap\s*/, "");
  const lines: string[] = ["mindmap"];
  const rootMatch = rest.match(/^(root(?:\(\([^)]*\)\)|\([^)]*\)|\[[^\]]*\]))\s*/);
  if (rootMatch) { lines.push("  " + rootMatch[1]); rest = rest.slice(rootMatch[0].length); }
  const tokens = rest.split(/\s+(?=::icon\()|(?<=\))\s+/).flatMap((t) =>
    t.split(/\s{2,}/).map((s) => s.trim()).filter(Boolean)
  );
  for (const token of tokens) {
    if (token.startsWith("::icon(")) lines[lines.length - 1] += " " + token;
    else lines.push("    " + token);
  }
  return lines.join("\n");
}

function fixPie(flat: string): string {
  let result = flat.replace(/^(pie(?:\s+title\s+[^"]*?)?)\s+(?=")/, "$1\n  ");
  result = result.replace(/\s*"([^"]+)"\s*:\s*(\S+)/g, '\n  "$1" : $2');
  return result;
}

export function fixMermaidBlock(source: string): string {
  const meaningful = source.split("\n").filter((l) => l.trim()).length;
  if (meaningful > 3) return source;
  const flat = source.split("\n").map((l) => l.trim()).filter(Boolean).join(" ");

  if (/^mindmap\b/.test(flat)) return fixMindmap(flat);
  if (/^pie\b/.test(flat)) return fixPie(flat);

  if (/^(graph|flowchart)\b/.test(flat)) {
    return flat
      .replace(/^((?:graph|flowchart)\s+\w+)\s+/, "$1\n  ")
      .replace(/;\s*/g, ";\n  ")
      .replace(/([\]})>|])\s+(?=\w+\s*(?:-->|---|-\.->|==>|~~>)\s)/g, "$1\n  ")
      .replace(/\s+(subgraph|end)\b/g, "\n  $1");
  }

  if (/^sequenceDiagram\b/.test(flat)) {
    return flat
      .replace(/^(sequenceDiagram)\s+/, "$1\n  ")
      .replace(/\s+(participant|actor|Note|loop|end|alt|else|opt|par|critical)\b/g, "\n  $1");
  }

  return source;
}

export function stripEmojis(source: string): string {
  return source.replace(
    /[\u{2300}-\u{25FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{1F300}-\u{1FAFF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu,
    ""
  );
}

export function fixMixedArrows(source: string): string {
  return source.replace(/(\w+)\s*==\s*"([^"]*)"\s*-->/g, "$1 -->|$2|");
}

export function fixBracketSequences(source: string): string {
  return source.replace(/\[::\]/g, "all-iface");
}

const VALID_DIAGRAM_TYPES = new Set([
  "flowchart", "graph", "sequenceDiagram", "classDiagram", "stateDiagram",
  "erDiagram", "journey", "gantt", "pie", "quadrantChart", "requirementDiagram",
  "gitGraph", "mindmap", "timeline", "sankey", "xychart", "block",
  "C4Context", "C4Container", "C4Component", "C4Deployment", "kanban",
  "architecture", "packet", "zenuml",
]);

export function upgradeGraphToFlowchart(source: string): string {
  let result = source.replace(/^(graph\s+(TB|TD|BT|LR|RL))\b/m, (_, _full, dir) => `flowchart ${dir}`);
  const firstLine = result.split("\n").find((l) => l.trim())?.trim() ?? "";
  const firstWord = firstLine.split(/[\s({[]/)[0];
  const looksLikeDiagramType = /^[a-zA-Z][a-zA-Z0-9]*$/.test(firstLine) || /^[a-zA-Z]+\s+(TB|TD|BT|LR|RL)$/.test(firstLine);
  if (firstWord && looksLikeDiagramType && !VALID_DIAGRAM_TYPES.has(firstWord)) {
    result = result.replace(/^.*$/m, "flowchart TB");
  }
  return result;
}

export function fixSubgraphNodeCollisions(source: string): string {
  const lines = source.split("\n");
  const subgraphIds = new Set<string>();
  for (const line of lines) {
    const m = line.match(/^\s*subgraph\s+"?([^"[\]({}\s]+)"?/);
    if (m) subgraphIds.add(m[1]);
  }
  if (subgraphIds.size === 0) return source;

  let result = source;
  for (const id of subgraphIds) {
    const nodeDefRe = new RegExp(
      `(^|(?<=\\s))${id}(?=\\s*[([{<|"\\n]|\\s*-->|\\s*-\\.->|\\s*===|\\s*---|\\s*$)`,
      "gm"
    );
    const newId = `${id}_node`;
    result = result.replace(nodeDefRe, (match, prefix, offset) => {
      const lineStart = result.lastIndexOf("\n", offset) + 1;
      const lineText = result.slice(lineStart, offset + match.length + 50);
      if (/^\s*subgraph\b/.test(lineText)) return match;
      return `${prefix}${newId}`;
    });
  }
  return result;
}

function isLightColor(hex: string): boolean {
  let r: number, g: number, b: number;
  const h = hex.replace("#", "");
  if (h.length === 3) {
    r = parseInt(h[0] + h[0], 16); g = parseInt(h[1] + h[1], 16); b = parseInt(h[2] + h[2], 16);
  } else {
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
  }
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.55;
}

export function fixStyleTextContrast(source: string): string {
  return source.replace(/^(\s*style\s+\S+\s+.*)$/gm, (line) => {
    if (/\bcolor:/.test(line)) return line;
    const fillMatch = line.match(/fill:(#[0-9a-fA-F]{3,6})\b/);
    if (!fillMatch) return line;
    if (isLightColor(fillMatch[1])) return line + ",color:#1e1e2e";
    return line;
  });
}

export function sanitizeMermaid(source: string): string {
  let result = source;
  result = stripEmojis(result);
  result = fixMixedArrows(result);
  result = fixBracketSequences(result);
  result = upgradeGraphToFlowchart(result);
  result = fixSubgraphNodeCollisions(result);
  result = fixStyleTextContrast(result);
  result = result.replace(/(?<=\S)  +/g, " ");
  result = result.replace(/\["\s+/g, '["');
  return result;
}

export function preprocessMermaid(content: string): string {
  return content.replace(
    /```mermaid\n([\s\S]*?)```/g,
    (_match, body: string) =>
      "```mermaid\n" + sanitizeMermaid(fixMermaidBlock(body)) + "```"
  );
}
