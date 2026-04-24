import type { ToolDefinition } from "../../types/index.js";
import { mcpClient } from "./mcpClient.js";
import type { McpToolInfo } from "./mcpClient.js";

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
 * Keeps type, enum, required -- removes description fields on individual properties.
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
    // Display tier mirrors the runtime default in commandRisk for unknown MCP tools.
    // Runtime authority is commandRisk.getRiskTier(); this stamp surfaces in the
    // toolbox UI EnrichedTool payload only.
    // TODO(P1): replace with annotation-derived tier (mcpAnnotationTier).
    riskTier: "execute",
  };
}

/** Patterns that suggest the user wants web/tool-related functionality. */
const MCP_WEB_PATTERN =
  /https?:\/\/|\bbrowse\b|\bscrape\b|\bweb\b|search online|look up|\burl\b|website|\bpages?\b|crawl|research|investigate|find out|learn about|look into|check online/i;
const MCP_TOOL_PATTERN =
  /find.*tool|discover|what can you|is there a way|available tools|mcp/i;

/** Airis gateway meta-tools (airis-find, airis-exec, airis-schema) are
 *  useful for broad tasks -- always inject them when the gateway is connected. */
const AIRIS_META_TOOLS = /^mcp_airis_(airis_find|airis_exec|airis_schema|airis_commands)/;

/**
 * Get dynamically discovered MCP tools that match the user's message.
 *
 * Airis gateway meta-tools are always injected when connected.
 * Other MCP tools (crawl4ai etc.) are only injected when web or
 * tool-discovery keywords are detected.
 *
 * Note: MeTube is handled by the built-in download_media tool,
 * not via MCP tool injection.
 */
export function getMcpTools(message: string): ToolDefinition[] {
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
