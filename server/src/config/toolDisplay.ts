import type { ToolDefinition } from "../types/index.js";
import { ALWAYS_ON_TOOL_NAMES, DISCOVERABLE_TOOL_NAMES } from "../services/tools/toolRouter.js";

export interface ToolCategoryDef {
  id: string;
  label: string;
  order: number;
}

export const TOOL_CATEGORIES: ToolCategoryDef[] = [
  { id: "shell", label: "Shell & Code Execution", order: 1 },
  { id: "file_io", label: "File I/O", order: 2 },
  { id: "code_search", label: "Code Search", order: 3 },
  { id: "web", label: "Web & Research", order: 4 },
  { id: "memory", label: "Memory & Knowledge", order: 5 },
  { id: "media", label: "Media & Video", order: 6 },
  { id: "ssh", label: "SSH & Remote", order: 7 },
  { id: "system", label: "System & Diagnostics", order: 8 },
  { id: "mcp_agents", label: "MCP & Agents", order: 9 },
  { id: "meta", label: "Meta Tools", order: 10 },
];

export const TOOL_CATEGORY_MAP: Record<string, string> = {
  exec_command: "shell",
  read_terminal: "shell",
  exec_script: "shell",
  write_file: "file_io",
  read_file: "file_io",
  add_script_to_project: "file_io",
  search_code: "code_search",
  find_files: "code_search",
  search_code_structural: "code_search",
  list_symbols: "code_search",
  web_crawl: "web",
  web_scrape: "web",
  query_url: "web",
  internet_search: "web",
  search_web_index: "web",
  browse_web: "web",
  search_knowledge: "web",
  delegate_research: "web",
  save_memory: "memory",
  search_memory: "memory",
  analyze_image: "media",
  generate_video: "media",
  generate_network_diagram: "media",
  download_file: "system",
  download_media: "system",
  ssh_connect: "ssh",
  ssh_run: "ssh",
  ssh_script: "ssh",
  ssh_read_file: "ssh",
  ssh_write_file: "ssh",
  ssh_tunnel: "ssh",
  ssh_list_connections: "ssh",
  ssh_disconnect: "ssh",
  get_system_info: "system",
  check_llama_updates: "system",
  discover_tools: "mcp_agents",
  connect_mcp_server: "mcp_agents",
  find_tool: "meta",
  call_tool: "meta",
  exec_tool_chain: "meta",
  run_code: "meta",
  search_tool_results: "meta",
};

const CATEGORY_MAP: Record<string, ToolCategoryDef> = Object.fromEntries(
  TOOL_CATEGORIES.map((c) => [c.id, c])
);

export function getCategoryForTool(name: string): ToolCategoryDef {
  const categoryId = TOOL_CATEGORY_MAP[name] ?? "system";
  return CATEGORY_MAP[categoryId] ?? CATEGORY_MAP["system"]!;
}

export type Availability = "always" | "triggered" | "conditional" | "discoverable";

const CONDITIONAL_TOOL_NAMES = new Set(["analyze_image"]);

export function computeAvailability(name: string): Availability {
  if (ALWAYS_ON_TOOL_NAMES.has(name)) return "always";
  if (DISCOVERABLE_TOOL_NAMES.has(name)) return "discoverable";
  if (CONDITIONAL_TOOL_NAMES.has(name)) return "conditional";
  return "triggered";
}

export function computeToggleable(availability: Availability): boolean {
  return availability !== "always";
}

// Per-tool token cost cache. Populated lazily on first getToolTokenCost() call
// from ALL_TOOL_DEFINITIONS. Tool definitions are immutable per process today,
// but any future code path that reloads tool definitions MUST also call
// resetTokenCostCache() to avoid silent stale reads.
let toolTokenCostCache: Map<string, number> | null = null;

export function resetTokenCostCache(): void {
  toolTokenCostCache = null;
}

/** TEST-ONLY. Reset the module-global cache between test cases. */
export function __resetTokenCostCacheForTests(): void {
  toolTokenCostCache = null;
}

async function getAllToolDefinitions(): Promise<ToolDefinition[]> {
  try {
    const mod = await import("../config/toolDefinitions.js") as { ALL_TOOL_DEFINITIONS?: ToolDefinition[] };
    if (mod.ALL_TOOL_DEFINITIONS) {
      return mod.ALL_TOOL_DEFINITIONS;
    }
  } catch {
    // P0-T2 not yet merged, ALL_TOOL_DEFINITIONS not available
  }
  return [];
}

export async function getToolTokenCost(name: string): Promise<number> {
  if (toolTokenCostCache === null) {
    toolTokenCostCache = new Map();
    const allTools = await getAllToolDefinitions();
    for (const tool of allTools) {
      const key = JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters });
      const cost = Math.ceil(key.length / 4);
      toolTokenCostCache.set(tool.name, cost);
    }
  }
  return toolTokenCostCache.get(name) ?? 0;
}
