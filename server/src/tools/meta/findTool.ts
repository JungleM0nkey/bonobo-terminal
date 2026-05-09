import { registerTool } from "../../services/tools/toolExecutor.js";
import {
  CORE_TOOL_DEFINITIONS,
  CODE_SEARCH_TOOLS,
  MEMORY_TOOLS,
  WEB_TOOLS,
  DOWNLOAD_TOOLS,
  BROWSER_TOOLS,
  SSH_TOOLS,
  SYSTEM_INFO_TOOLS,
  LLAMA_UPDATE_TOOLS,
  VIDEO_TOOLS,
  YOUTUBE_TOOLS,
  DIAGRAM_TOOLS,
  KNOWLEDGE_TOOLS,
  MCP_TOOLS,
  RUN_CODE_TOOLS,
  META_TOOLS,
  MODEL_INSTALL_TOOLS,
} from "../../config/toolDefinitions.js";
import { TOOL_TRIGGERS, DISCOVERABLE_TOOL_NAMES } from "../../services/tools/toolRouter.js";
import type { ToolDefinition } from "../../types/index.js";

interface ToolEntry {
  tool: ToolDefinition;
  group: string;
}

/** Build a flat catalog of every built-in tool with its group name. */
function buildCatalog(): ToolEntry[] {
  const groups: Array<{ name: string; tools: ToolDefinition[] }> = [
    { name: "Core", tools: CORE_TOOL_DEFINITIONS },
    { name: "Code Search", tools: CODE_SEARCH_TOOLS },
    { name: "Memory", tools: MEMORY_TOOLS },
    { name: "Web", tools: WEB_TOOLS },
    { name: "Download", tools: DOWNLOAD_TOOLS },
    { name: "Browser", tools: BROWSER_TOOLS },
    { name: "SSH", tools: SSH_TOOLS },
    { name: "System Info", tools: SYSTEM_INFO_TOOLS },
    { name: "Llama Updates", tools: LLAMA_UPDATE_TOOLS },
    { name: "Video", tools: VIDEO_TOOLS },
    { name: "YouTube", tools: YOUTUBE_TOOLS },
    { name: "Diagrams", tools: DIAGRAM_TOOLS },
    { name: "Knowledge Base", tools: KNOWLEDGE_TOOLS },
    { name: "MCP Management", tools: MCP_TOOLS },
    { name: "Sandbox", tools: RUN_CODE_TOOLS },
    { name: "Meta", tools: META_TOOLS },
    { name: "Model Install", tools: MODEL_INSTALL_TOOLS },
  ];

  const entries: ToolEntry[] = [];
  const seen = new Set<string>();

  for (const g of groups) {
    for (const tool of g.tools) {
      if (!seen.has(tool.name)) {
        seen.add(tool.name);
        entries.push({ tool, group: g.name });
      }
    }
  }

  return entries;
}

/** Format parameter schema inline for display. */
function formatParams(params: Record<string, unknown>): string {
  const props = params.properties as Record<string, Record<string, unknown>> | undefined;
  if (!props || Object.keys(props).length === 0) return "(no parameters)";

  const required = new Set<string>(
    Array.isArray(params.required) ? (params.required as string[]) : [],
  );

  const parts: string[] = [];
  for (const [key, val] of Object.entries(props)) {
    const type = val?.type ?? "any";
    const req = required.has(key) ? "*" : "";
    const desc = val?.description ? ` -- ${val.description}` : "";
    const enumVals = val?.enum ? ` [${(val.enum as string[]).join("|")}]` : "";
    parts.push(`${key}${req}: ${type}${enumVals}${desc}`);
  }

  return parts.join(", ");
}

registerTool("find_tool", async (args, _context) => {
  const query = String(args.query ?? "").toLowerCase().trim();
  if (!query) {
    return "Please provide a query describing what you need (e.g. 'search code', 'SSH into server', 'generate video').";
  }

  const catalog = buildCatalog();

  // Tokenize query into individual words for matching.
  // "search code" → ["search", "code"] — each word checked independently.
  // Also normalize: replace spaces with _ for name matching ("search code" → "search_code").
  const queryWords = query.split(/\s+/).filter((w) => w.length >= 3); // skip short words like "a", "to"
  const normalizedQuery = query.replace(/\s+/g, "_");

  // Three-tier additive scoring
  const scored: Array<{ entry: ToolEntry; score: number }> = [];

  // Precompute trigger matches: which groups fire for this query
  const triggerGroupLabels = new Set<string>();
  for (const trigger of TOOL_TRIGGERS) {
    if (trigger.pattern.test(query)) {
      triggerGroupLabels.add(trigger.label);
    }
  }

  // Map trigger labels to the tool names they contain
  const triggerToolNames = new Set<string>();
  for (const trigger of TOOL_TRIGGERS) {
    if (triggerGroupLabels.has(trigger.label)) {
      for (const t of trigger.tools) {
        triggerToolNames.add(t.name);
      }
    }
  }

  for (const entry of catalog) {
    let score = 0;

    // Tier 1: name substring match (+3)
    // Check both the original query and normalized form (spaces → underscores)
    const nameLower = entry.tool.name.toLowerCase();
    if (nameLower.includes(query) || nameLower.includes(normalizedQuery) ||
        queryWords.some((w) => nameLower.includes(w))) {
      score += 3;
    }

    // Tier 2: description substring match (+2)
    const descLower = entry.tool.description.toLowerCase();
    if (descLower.includes(query) ||
        queryWords.some((w) => descLower.includes(w))) {
      score += 2;
    }

    // Tier 3: trigger group match (+1)
    if (triggerToolNames.has(entry.tool.name)) {
      score += 1;
    }

    if (score > 0) {
      scored.push({ entry, score });
    }
  }

  // Sort by score descending, take top 5
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 5);

  if (top.length === 0) {
    // No matches — return available categories
    const categories = [...new Set(catalog.map((e) => e.group))];
    return `No tools matching "${query}". Available categories: ${categories.join(", ")}. Try a broader query.`;
  }

  const lines: string[] = [`Found ${top.length} tool(s) matching "${query}":\n`];
  for (let i = 0; i < top.length; i++) {
    const { entry } = top[i];
    const badge = DISCOVERABLE_TOOL_NAMES.has(entry.tool.name)
      ? " [discoverable — use call_tool to invoke]"
      : " [loaded — call directly]";
    lines.push(`${i + 1}. ${entry.tool.name}${badge} [${entry.group}]`);
    lines.push(`   ${entry.tool.description}`);
    lines.push(`   Parameters: ${formatParams(entry.tool.parameters)}`);
    lines.push("");
  }

  return lines.join("\n");
});
