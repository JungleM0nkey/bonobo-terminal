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
} from "../config/toolDefinitions.js";

// Re-export everything for backward compatibility
export {
  CORE_TOOL_DEFINITIONS,
  CODE_SEARCH_TOOLS,
  MEMORY_TOOLS,
  WEB_TOOLS,
  DOWNLOAD_TOOLS,
  BROWSER_TOOLS,
  SSH_TOOLS,
} from "../config/toolDefinitions.js";

export {
  getRiskTier,
  needsApproval,
} from "./commandRisk.js";

// ---------------------------------------------------------------------------
// Keyword patterns for dynamic tool loading
// ---------------------------------------------------------------------------

const TOOL_TRIGGERS: Array<{
  pattern: RegExp;
  tools: ToolDefinition[];
}> = [
  {
    pattern:
      /find|search|grep|where|locate|definition|function|class|import|struct|method|symbol|pattern|codebase|reference|usage|variable|type|interface|enum|const|export/i,
    tools: CODE_SEARCH_TOOLS,
  },
  {
    pattern:
      /remember|recall|last time|before|history|past|save.*(?:this|that)|don't forget/i,
    tools: MEMORY_TOOLS,
  },
  {
    pattern:
      /https?:\/\/|browse|scrape|web|search online|look up|url|website|page/i,
    tools: WEB_TOOLS,
  },
  {
    pattern:
      /research|investigate|find out|learn about|look into|check online|what do we know about/i,
    tools: WEB_TOOLS,
  },
  {
    pattern:
      /search (?:the web|the internet|online for)|google|latest news|current price/i,
    tools: WEB_TOOLS.filter((t) => t.name === "internet_search"),
  },
  {
    pattern:
      /find.*tool|discover|what can you|is there a way|available tools|mcp/i,
    tools: WEB_TOOLS.filter((t) => t.name === "discover_tools"),
  },
  {
    pattern:
      /browse|click|fill.*form|interact.*page|button|submit|navigate.*page|agent.?browser/i,
    tools: BROWSER_TOOLS,
  },
  {
    pattern:
      /ssh|remote|server|connect|tunnel|deploy|infrastructure/i,
    tools: SSH_TOOLS,
  },
  {
    pattern:
      /download|fetch.*file|save.*file|pull.*model|\.gguf|\.safetensors|huggingface\.co.*resolve|grab.*file|get.*rom|rom.*download/i,
    tools: DOWNLOAD_TOOLS,
  },
];

// ---------------------------------------------------------------------------
// Dynamic MCP tool injection
// ---------------------------------------------------------------------------

/**
 * Convert MCP tool info into our ToolDefinition format for the LLM.
 */
function mcpToolToDefinition(tool: McpToolInfo): ToolDefinition {
  return {
    name: "mcp_" + tool.qualifiedName.replace(/\./g, "_"), // e.g., "mcp_crawl4ai_md"
    description: tool.description ?? `MCP tool: ${tool.qualifiedName}`,
    parameters: tool.inputSchema,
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
 * Airis gateway meta-tools are always injected when connected (they are
 * lightweight discovery/execution wrappers that let the LLM decide which
 * underlying servers to use). Other MCP tools (crawl4ai etc.) are only
 * injected when web or tool-discovery keywords are detected.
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

/**
 * Select relevant tools based on user message content.
 * Dynamically loads additional tool groups based on keywords.
 */
export function selectTools(message: string): ToolDefinition[] {
  const tools = [...CORE_TOOL_DEFINITIONS];
  const addedNames = new Set(tools.map((t) => t.name));

  for (const trigger of TOOL_TRIGGERS) {
    if (trigger.pattern.test(message)) {
      for (const tool of trigger.tools) {
        if (!addedNames.has(tool.name)) {
          tools.push(tool);
          addedNames.add(tool.name);
        }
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

  // Cap at 16 tools to keep small models focused.
  // Core tools (first 8) are always kept; extras are trimmed from the end.
  const MAX_TOOLS = 16;
  if (tools.length > MAX_TOOLS) {
    tools.length = MAX_TOOLS;
  }

  return tools;
}
