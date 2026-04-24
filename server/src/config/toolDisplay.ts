import { ALWAYS_ON_TOOL_NAMES, DISCOVERABLE_TOOL_NAMES } from "../services/tools/toolRouter.js";
import { ALL_TOOL_DEFINITIONS } from "./toolDefs/index.js";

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

const CATEGORY_MAP: Record<string, ToolCategoryDef> = Object.fromEntries(
  TOOL_CATEGORIES.map((c) => [c.id, c])
);

export function getCategoryForTool(name: string): ToolCategoryDef {
  const def = ALL_TOOL_DEFINITIONS.find((t) => t.name === name);
  const categoryId = (def as unknown as { category?: string })?.category ?? "system";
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

export async function getToolTokenCost(name: string): Promise<number> {
  if (toolTokenCostCache === null) {
    toolTokenCostCache = new Map();
    for (const tool of ALL_TOOL_DEFINITIONS) {
      const key = JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters });
      const cost = Math.ceil(key.length / 4);
      toolTokenCostCache.set(tool.name, cost);
    }
  }
  return toolTokenCostCache.get(name) ?? 0;
}
