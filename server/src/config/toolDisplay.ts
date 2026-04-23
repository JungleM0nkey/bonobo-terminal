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
  write_file: "file_io",
  read_file: "file_io",
  glob_files: "file_io",
  grep: "code_search",
  web_crawl: "web",
  web_search: "web",
  memory_search: "memory",
  memory_update: "memory",
  generate_video: "media",
  generate_image: "media",
  ssh_connect: "ssh",
  ssh_list_connections: "ssh",
  sftp_upload: "ssh",
  sftp_download: "ssh",
  get_system_info: "system",
  diagnostic_check: "system",
  use_mcp_tool: "mcp_agents",
  list_mcp_servers: "mcp_agents",
  exec_tool_chain: "meta",
  run_code: "meta",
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

let toolTokenCostCache: Map<string, number> | null = null;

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
