import { registerTool } from "../../services/tools/toolExecutor.js";
import { mcpClient } from "../../services/mcp/mcpClient.js";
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
} from "../../config/toolDefinitions.js";

registerTool("discover_tools", async (args, _context) => {
  const query = String(args.query ?? "").toLowerCase();

  // Collect ALL built-in tools
  const builtIn = [
    ...CORE_TOOL_DEFINITIONS,
    ...CODE_SEARCH_TOOLS,
    ...MEMORY_TOOLS,
    ...WEB_TOOLS,
    ...DOWNLOAD_TOOLS,
    ...YOUTUBE_TOOLS,
    ...BROWSER_TOOLS,
    ...SSH_TOOLS,
    ...SYSTEM_INFO_TOOLS,
    ...LLAMA_UPDATE_TOOLS,
    ...VIDEO_TOOLS,
    ...DIAGRAM_TOOLS,
    ...KNOWLEDGE_TOOLS,
    ...MCP_TOOLS,
    ...RUN_CODE_TOOLS,
    ...META_TOOLS,
  ];

  // Collect MCP tools (fresh listing to pick up newly connected servers)
  let mcpTools: Awaited<ReturnType<typeof mcpClient.listTools>>;
  try {
    mcpTools = await mcpClient.listTools();
  } catch {
    // Fall back to cached tools if refresh fails
    mcpTools = mcpClient.getCachedTools();
  }

  // Map built-in group names for display
  const groupMap = new Map<object, string>();
  groupMap.set(CORE_TOOL_DEFINITIONS, "Core");
  groupMap.set(CODE_SEARCH_TOOLS, "Code Search");
  groupMap.set(MEMORY_TOOLS, "Memory");
  groupMap.set(WEB_TOOLS, "Web");
  groupMap.set(DOWNLOAD_TOOLS, "Download");
  groupMap.set(BROWSER_TOOLS, "Browser");
  groupMap.set(SSH_TOOLS, "SSH");
  groupMap.set(SYSTEM_INFO_TOOLS, "System Info");
  groupMap.set(LLAMA_UPDATE_TOOLS, "Llama Updates");
  groupMap.set(VIDEO_TOOLS, "Video");
  groupMap.set(YOUTUBE_TOOLS, "YouTube");
  groupMap.set(DIAGRAM_TOOLS, "Diagrams");
  groupMap.set(KNOWLEDGE_TOOLS, "Knowledge Base");
  groupMap.set(MCP_TOOLS, "MCP Management");
  groupMap.set(RUN_CODE_TOOLS, "Sandbox");
  groupMap.set(META_TOOLS, "Meta-Tools");

  // Build structured entries for built-in tools
  const builtInEntries: Array<{ name: string; description: string; group: string }> = [];
  for (const [arr, group] of groupMap) {
    const defs = arr as typeof builtIn;
    for (const t of defs) {
      if (query && !t.name.toLowerCase().includes(query) && !t.description.toLowerCase().includes(query)) {
        continue;
      }
      builtInEntries.push({ name: t.name, description: t.description, group });
    }
  }

  // Build structured entries for MCP tools
  const mcpEntries: Array<{ name: string; description: string; server: string }> = [];
  for (const t of mcpTools) {
    if (query && !t.qualifiedName.toLowerCase().includes(query) && !(t.description?.toLowerCase().includes(query) ?? false)) {
      continue;
    }
    mcpEntries.push({
      name: t.qualifiedName,
      description: t.description ?? "(no description)",
      server: t.serverName,
    });
  }

  if (builtInEntries.length === 0 && mcpEntries.length === 0) {
    return query
      ? `No tools matching "${query}" found.`
      : "No tools available.";
  }

  // Return JSON-structured output that the frontend can parse and render as a table.
  // The LLM also gets a readable version since tool results go into context.
  const structured = {
    total: builtInEntries.length + mcpEntries.length,
    builtIn: builtInEntries,
    mcp: mcpEntries,
  };

  // Dual format: JSON on first line (for frontend parsing), then human-readable text (for LLM context)
  const jsonLine = `<!--TOOL_LIST_JSON:${JSON.stringify(structured)}-->`;

  const textLines: string[] = [];
  textLines.push(`${structured.total} tools available:\n`);

  if (builtInEntries.length > 0) {
    textLines.push(`## Built-in Tools (${builtInEntries.length})\n`);
    for (const t of builtInEntries) {
      textLines.push(`${t.name}: ${t.description}`);
    }
  }

  if (mcpEntries.length > 0) {
    textLines.push(`\n## MCP Tools (${mcpEntries.length})\n`);
    for (const t of mcpEntries) {
      textLines.push(`${t.name}: ${t.description}`);
    }
  }

  return `${jsonLine}\n${textLines.join("\n")}`;
});
