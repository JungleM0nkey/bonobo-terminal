import type { ToolDefinition } from "../types/index.js";
import { mcpClient } from "./mcpClient.js";
import type { McpToolInfo } from "./mcpClient.js";

// Import tool definitions (pure data)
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
  KNOWLEDGE_TOOLS,
  YOUTUBE_TOOLS,
  DEVIANTART_TOOLS,
  DIAGRAM_TOOLS,
  MCP_TOOLS,
  RUN_CODE_TOOLS,
  META_TOOLS,
  TOOL_RESULT_TOOLS,
} from "../config/toolDefinitions.js";

// Memory tools are always available (not gated behind keywords).
// The system prompt instructs the model when to use them proactively.
const ALWAYS_ON_TOOLS: ToolDefinition[] = [
  ...CORE_TOOL_DEFINITIONS,
  ...MEMORY_TOOLS.filter((t) => t.name === "save_memory" || t.name === "search_memory"),
  ...RUN_CODE_TOOLS,
];

export {
  getRiskTier,
  needsApproval,
} from "./commandRisk.js";

// ---------------------------------------------------------------------------
// Keyword patterns for dynamic tool loading
// ---------------------------------------------------------------------------

export const TOOL_TRIGGERS: Array<{
  label: string;
  pattern: RegExp;
  tools: ToolDefinition[];
}> = [
  // ── Specific-purpose tools first (higher priority under the 16-tool cap) ──
  {
    label: "deviantart",
    pattern:
      /deviantart|deviant\s*art|deviant.*gallery|gallery.?dl|artwork.*download|download.*artwork|download.*art\b|art.*gallery/i,
    tools: DEVIANTART_TOOLS,
  },
  {
    label: "download",
    pattern:
      /download|fetch.*file|save.*file|pull.*model|\.gguf|\.safetensors|huggingface\.co.*resolve|grab.*file|get.*rom|rom.*download/i,
    tools: DOWNLOAD_TOOLS,
  },
  {
    label: "youtube",
    pattern:
      /youtube\.com|youtu\.be|yt-?dlp|download.*video|download.*song|download.*music|download.*audio|video.*download|playlist/i,
    tools: YOUTUBE_TOOLS,
  },
  {
    label: "ssh",
    pattern:
      /\bssh\b|\bscp\b|\bsftp\b|remote\s+(host|server|machine|box)|ssh\s+(into|to|connect)|tunnel\s+port|\bdeploy\s+(to|on|via)\b|\binfrastructure\b/i,
    tools: SSH_TOOLS,
  },
  // ── Code search ──
  {
    label: "search",
    pattern:
      /\b(grep|rg|ripgrep)\b|search\s+(code|files?|for\s+\w)|find\s+(definition|function|class|import|usage|reference|symbol|method)|locate\s+\w+|\bcodebase\b|code\s*search|find.*(?:in|across)\s+(?:the\s+)?(?:code|files?|project|repo)/i,
    tools: CODE_SEARCH_TOOLS,
  },
  // ── General web tools (lower priority — broad triggers consume cap slots) ──
  {
    label: "web",
    pattern:
      /https?:\/\/|browse|scrape|web|search online|look up|url|website|page/i,
    tools: WEB_TOOLS,
  },
  {
    label: "research",
    pattern:
      /research|investigate|find out|learn about|look into|check online|what do we know about/i,
    tools: WEB_TOOLS,
  },
  {
    label: "internet-search",
    pattern:
      /search (?:the web|the internet|online for)|google|latest news|current price/i,
    tools: WEB_TOOLS.filter((t) => t.name === "internet_search"),
  },
  {
    label: "discover",
    pattern:
      /find.*tool|discover|what can you|is there a way|available tools|mcp/i,
    tools: MCP_TOOLS,
  },
  {
    label: "browser",
    pattern:
      /\bbrowse\b|click\b|fill.*form|interact.*page|\bbutton\b(?![\s-]*(?:up|down|shirt|collar))|submit\b|navigate.*page|agent.?browser/i,
    tools: BROWSER_TOOLS,
  },
  {
    label: "system-info",
    pattern:
      /\b(hardware|gpu|vram|cpu cores|ram usage|memory capacity|system info|specs|topology|disk space|what machine|what server|nvidia|radeon|fit in (?:vram|memory)|model.*(?:run|fit)|system resources|network|subnet|hosts|devices on|what.*connected|network diagram|ip address|interfaces)\b/i,
    tools: SYSTEM_INFO_TOOLS,
  },
  {
    label: "diagram",
    pattern:
      /\b(network diagram|network map|topology diagram|draw.*network|map.*network|diagram.*network|visuali[sz]e.*network|network.*layout)\b/i,
    tools: DIAGRAM_TOOLS,
  },
  {
    label: "llama-update",
    pattern:
      /\b(update llama|latest llama version|ik_llama update|binary update|upgrade llama|llama version|update ik_llama|new llama build)\b/i,
    tools: LLAMA_UPDATE_TOOLS,
  },
  {
    label: "video",
    pattern:
      /\b(generate[_\s]video|generate.*video|make.*video|create.*video|image.?to.?video|ltx|animate.*(?:image|photo|picture|screenshot)|video.*from.*(?:image|photo)|turn.*(?:into|to).*video)\b/i,
    tools: VIDEO_TOOLS,
  },
  {
    label: "knowledge",
    pattern:
      /knowledge|document|uploaded|saved|knowledge base|check my files|my documents|what I uploaded|from the file|from my notes/i,
    tools: KNOWLEDGE_TOOLS,
  },
  {
    label: "tool-results",
    pattern:
      /previous.*result|earlier.*result|recall.*(?:result|output)|from before|what did.*(?:return|output|show)|past.*(?:result|output)/i,
    tools: TOOL_RESULT_TOOLS,
  },
  {
    label: "mcp",
    pattern:
      /\b(connect.*(?:mcp|server)|add.*(?:mcp|tool server)|install.*mcp|mcp.*(?:server|connect|add|setup)|new tools?|npx.*mcp)\b/i,
    tools: MCP_TOOLS,
  },
];

// ---------------------------------------------------------------------------
// Dynamic MCP tool injection
// ---------------------------------------------------------------------------

/**
 * Truncate a description to its first sentence (max ~120 chars) to save tokens.
 */
function truncateDescription(desc: string, maxLen = 120): string {
  // First sentence boundary
  const sentenceEnd = desc.search(/[.!?]\s/);
  if (sentenceEnd > 0 && sentenceEnd < maxLen) {
    return desc.slice(0, sentenceEnd + 1);
  }
  if (desc.length <= maxLen) return desc;
  return desc.slice(0, maxLen - 1) + "\u2026";
}

/**
 * Strip verbose parameter descriptions from MCP tool schemas.
 * Keeps type, enum, required — removes description fields on individual properties.
 */
function compactSchema(schema: Record<string, unknown>): Record<string, unknown> {
  if (!schema || typeof schema !== "object") return schema;
  const result = { ...schema };
  const props = result.properties as Record<string, Record<string, unknown>> | undefined;
  if (props && typeof props === "object") {
    const compacted: Record<string, Record<string, unknown>> = {};
    for (const [key, val] of Object.entries(props)) {
      if (val && typeof val === "object") {
        // Keep type and enum, drop verbose description
        const { description: _desc, ...rest } = val;
        compacted[key] = rest;
      } else {
        compacted[key] = val;
      }
    }
    result.properties = compacted;
  }
  return result;
}

/**
 * Convert MCP tool info into our ToolDefinition format for the LLM.
 * Applies description truncation and schema compaction to reduce token overhead.
 */
function mcpToolToDefinition(tool: McpToolInfo): ToolDefinition {
  return {
    name: "mcp_" + tool.qualifiedName.replace(/\./g, "_"), // e.g., "mcp_crawl4ai_md"
    description: truncateDescription(tool.description ?? `MCP tool: ${tool.qualifiedName}`),
    parameters: compactSchema(tool.inputSchema),
    riskTier: "read", // MCP tools default to read; can be overridden via RISK_TIERS
  };
}

/** Patterns that suggest the user wants web/tool-related functionality. */
const MCP_WEB_PATTERN =
  /https?:\/\/|browse|scrape|web|search online|look up|url|website|page|crawl|research|investigate|find out|learn about|look into|check online/i;
const MCP_TOOL_PATTERN =
  /find.*tool|discover|what can you|is there a way|available tools|mcp/i;

/** Airis gateway meta-tools (airis-find, airis-exec, airis-schema) are
 *  useful for broad tasks — always inject them when the gateway is connected. */
const AIRIS_META_TOOLS = /^mcp_airis_(airis_find|airis_exec|airis_schema|airis_commands)/;

/**
 * Get dynamically discovered MCP tools that match the user's message.
 *
 * Airis gateway meta-tools are always injected when connected.
 * Other MCP tools (crawl4ai etc.) are only injected when web or
 * tool-discovery keywords are detected.
 *
 * Note: MeTube is handled by the built-in download_youtube tool,
 * not via MCP tool injection.
 */
function getMcpTools(message: string): ToolDefinition[] {
  const cached = mcpClient.getCachedTools();
  if (cached.length === 0) return [];

  const webMatch =
    MCP_WEB_PATTERN.test(message) || MCP_TOOL_PATTERN.test(message);

  return cached
    .map(mcpToolToDefinition)
    .filter((t) => {
      // Airis meta-tools are always available
      if (AIRIS_META_TOOLS.test(t.name)) return true;
      // Other MCP tools only when keyword-triggered
      return webMatch;
    });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Metadata about tool selection (for telemetry). */
export interface ToolSelectionMeta {
  tools: ToolDefinition[];
  triggersFired: string[];
  mcpToolsCount: number;
  toolCap: number;
}

/**
 * Select relevant tools based on user message content.
 * Dynamically loads additional tool groups based on keywords.
 */
export function selectTools(message: string): ToolDefinition[] {
  return selectToolsWithMeta(message).tools;
}

/** Options for tool selection. */
export interface SelectToolsOptions {
  /** When true, meta-tools (find_tool/call_tool) are injected and the tool cap is raised. */
  remote?: boolean;
}

/**
 * Like `selectTools` but also returns metadata about which keyword
 * triggers fired and how many MCP tools were injected.
 *
 * When `opts.remote` is true, meta-tools (find_tool + call_tool) are added
 * so the model can still discover tools that keyword routing missed, and the
 * tool cap is raised to 24 (remote models have large contexts).
 */
export function selectToolsWithMeta(message: string, opts?: SelectToolsOptions): ToolSelectionMeta {
  const isRemote = opts?.remote ?? false;
  const tools = [...ALWAYS_ON_TOOLS];
  const addedNames = new Set(tools.map((t) => t.name));
  const triggersFired: string[] = [];

  for (const trigger of TOOL_TRIGGERS) {
    if (trigger.pattern.test(message)) {
      triggersFired.push(trigger.label);
      for (const tool of trigger.tools) {
        if (!addedNames.has(tool.name)) {
          tools.push(tool);
          addedNames.add(tool.name);
        }
      }
    }
  }

  // Remote models: inject meta-tools (find_tool + call_tool) as supplementary
  // discovery mechanism for tools the keyword router didn't match.
  if (isRemote) {
    for (const tool of META_TOOLS) {
      if (!addedNames.has(tool.name)) {
        tools.push(tool);
        addedNames.add(tool.name);
      }
    }
  }

  // Inject dynamically discovered MCP tools
  const mcpTools = getMcpTools(message);
  for (const tool of mcpTools) {
    if (!addedNames.has(tool.name)) {
      tools.push(tool);
      addedNames.add(tool.name);
    }
  }

  // Remote models have large contexts — raise cap to 24.
  // Local small models stay at 16 to keep them focused.
  const MAX_TOOLS = isRemote ? 24 : 16;
  if (tools.length > MAX_TOOLS) {
    tools.length = MAX_TOOLS;
  }

  return {
    tools,
    triggersFired,
    mcpToolsCount: mcpTools.length,
    toolCap: MAX_TOOLS,
  };
}
