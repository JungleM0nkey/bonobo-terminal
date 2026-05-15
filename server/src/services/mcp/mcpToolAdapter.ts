import type { ToolDefinition } from "../../types/index.js";
import { mcpClient } from "./mcpClient.js";
import type { McpToolInfo } from "./mcpClient.js";
import { mcpAnnotationTier } from "./mcpAnnotationTier.js";
import { MCP_UNKNOWN_DEFAULT_TIER } from "../tools/commandRisk.js";
import { getDisabledMcpTools } from "../../config/mcpToolState.js";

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
 * Minimal interface for the parts of mcpClient that mcpToolAdapter consumes.
 * Lets tests inject a fake without `mock.module` (which is process-wide in Bun
 * and pollutes other test files that import the real `McpClientService` etc.
 * from the same module path).
 */
export interface McpClientForAdapter {
  getCachedTools(): McpToolInfo[];
  isServerTrusted(serverName: string): boolean;
}

/**
 * Convert MCP tool info into our ToolDefinition format for the LLM.
 * Applies description truncation and schema compaction to reduce token overhead.
 *
 * The optional `_client` parameter is for unit-test injection only — production
 * callers use the default `mcpClient` singleton via getMcpTools.
 */
function mcpToolToDefinition(tool: McpToolInfo, client: McpClientForAdapter = mcpClient): ToolDefinition {
  const trusted = client.isServerTrusted(tool.serverName);
  const tier = mcpAnnotationTier(tool.annotations, trusted) ?? MCP_UNKNOWN_DEFAULT_TIER;
  return {
    name: "mcp_" + tool.qualifiedName.replace(/\./g, "_"), // e.g., "mcp_crawl4ai_md"
    title: tool.title,                              // populated when MCP server provides it
    description: truncateDescription(tool.description ?? `MCP tool: ${tool.qualifiedName}`),
    parameters: compactSchema(tool.inputSchema),
    riskTier: tier,                                 // annotation-derived (was hardcoded "execute" — P2's TODO(P1))
    annotations: tool.annotations,                  // flows through for ToolRow badges
    // Display tier mirrors commandRisk.getRiskTier resolution. Annotations flow
    // through for UI badges; the runtime tier is computed by mcpAnnotationTier
    // (see services/mcp/mcpAnnotationTier.ts).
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
export function getMcpTools(message: string, _client: McpClientForAdapter = mcpClient): ToolDefinition[] {
  const cached = _client.getCachedTools();
  if (cached.length === 0) return [];

  const webMatch =
    MCP_WEB_PATTERN.test(message) || MCP_TOOL_PATTERN.test(message);

  // Honor the user's per-tool disable list before routing — disabled tools
  // never reach the LLM definition list. See server/src/config/mcpToolState.ts.
  const disabled = getDisabledMcpTools();

  return cached
    .filter((t) => !disabled.has(`${t.serverName}::${t.name}`))
    .map((t) => mcpToolToDefinition(t, _client))
    .filter((t) => {
      // Airis meta-tools are always available
      if (AIRIS_META_TOOLS.test(t.name)) return true;
      // Other MCP tools only when keyword-triggered
      return webMatch;
    });
}
