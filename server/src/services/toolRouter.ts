import type { ToolDefinition } from "../types/index.js";
import { mcpClient } from "./mcpClient.js";
import type { McpToolInfo } from "./mcpClient.js";
import { sshConfigParser } from "./sshConfigParser.js";
import { createLogger } from "../utils/logger.js";

// Import tool definitions (pure data)
import {
  CORE_TOOL_DEFINITIONS,
  CODE_SEARCH_TOOLS,
  MEMORY_TOOLS,
  WEB_TOOLS,
  BROWSER_TOOLS,
  SSH_TOOLS,
  KNOWLEDGE_TOOLS,
  MCP_TOOLS,
  RUN_CODE_TOOLS,
  META_TOOLS,
  TOOL_RESULT_TOOLS,
  RESEARCH_AGENT_TOOLS,
} from "../config/toolDefinitions.js";

const log = createLogger("tool-router");

// Memory tools are always available (not gated behind keywords).
// The system prompt instructs the model when to use them proactively.
const ALWAYS_ON_TOOLS: ToolDefinition[] = [
  ...CORE_TOOL_DEFINITIONS,
  ...MEMORY_TOOLS.filter((t) => t.name === "save_memory" || t.name === "search_memory"),
  ...RUN_CODE_TOOLS,
  ...META_TOOLS,
];

/** Names of always-on tools — used by orchestrator to prune follow-up rounds safely. */
export const ALWAYS_ON_TOOL_NAMES = new Set(ALWAYS_ON_TOOLS.map((t) => t.name));

/** Tools available via find_tool/call_tool but NOT injected into <tools>.
 *  Removing a name from this set instantly restores keyword routing (rollback). */
export const DISCOVERABLE_TOOL_NAMES = new Set([
  "generate_video",
  "download_youtube",
  "download_deviantart",
  "download_file",
  "get_system_info",
  "check_llama_updates",
  "generate_network_diagram",
  "generate_diagram",
]);

export {
  getRiskTier,
  needsApproval,
} from "./commandRisk.js";

// ---------------------------------------------------------------------------
// Keyword patterns for dynamic tool loading
// ---------------------------------------------------------------------------

/** Base SSH trigger pattern — always present. */
const SSH_BASE_PATTERN =
  /\bssh\b|\bscp\b|\bsftp\b|remote\s+(host|server|machine|box)|ssh\s+(into|to|connect)|tunnel\s+port|\bdeploy\s+(to|on|via)\b|\binfrastructure\b/i;

/** Cached host aliases from ~/.ssh/config, used to dynamically extend SSH triggers. */
let sshHostAliases: string[] = [];

/**
 * Build the SSH trigger regex, combining the base pattern with known host aliases.
 * Host aliases are word-boundary matched to avoid false positives.
 */
function buildSshPattern(): RegExp {
  if (sshHostAliases.length === 0) return SSH_BASE_PATTERN;
  // Escape aliases for regex safety, add word boundaries
  const escaped = sshHostAliases.map(h => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const hostAlt = escaped.map(h => `\\b${h}\\b`).join("|");
  return new RegExp(`${SSH_BASE_PATTERN.source}|${hostAlt}`, "i");
}

/**
 * Initialize dynamic SSH host aliases from ~/.ssh/config.
 * Called at server startup. Filters out overly generic aliases (single char,
 * common words) that would cause false trigger matches.
 */
export async function initSshHostTriggers(): Promise<void> {
  try {
    const hosts = await sshConfigParser.listHosts();
    // Filter out aliases that are too generic for keyword matching
    const GENERIC = new Set(["localhost", "server", "host", "default", "dev", "prod", "staging", "test", "switch", "gateway", "proxy", "backup", "master", "slave", "node"]);
    sshHostAliases = hosts.filter(h =>
      h.length >= 3 &&
      !GENERIC.has(h.toLowerCase()) &&
      !/[*?]/.test(h) &&
      !/^\d+\.\d+\.\d+\.\d+$/.test(h), // skip bare IPs — not useful as trigger keywords
    );
    if (sshHostAliases.length > 0) {
      // Update the SSH trigger pattern in place
      const sshTrigger = TOOL_TRIGGERS.find(t => t.label === "ssh");
      if (sshTrigger) sshTrigger.pattern = buildSshPattern();
      log.info(`SSH host aliases loaded: ${sshHostAliases.join(", ")}`);
    }
  } catch {
    // Non-fatal — SSH triggers still work with base keywords
    log.info("Could not load SSH host aliases from ~/.ssh/config");
  }
}

/** Get the currently loaded SSH host aliases (for task pattern injection). */
export function getSshHostAliases(): string[] {
  return sshHostAliases;
}

export const TOOL_TRIGGERS: Array<{
  label: string;
  pattern: RegExp;
  tools: ToolDefinition[];
}> = [
  // ── Specific-purpose tools first (higher priority under the 16-tool cap) ──
  {
    label: "ssh",
    pattern: buildSshPattern(), // dynamically extended after initSshHostTriggers()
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
      /https?:\/\/|\bbrowse\b|\bscrape\b|\bweb\b|search online|look up|\burl\b|website|\bpages?\b/i,
    tools: WEB_TOOLS,
  },
  {
    label: "research",
    pattern:
      /research|investigate|find out|learn about|look into|check online|what do we know about/i,
    tools: [...WEB_TOOLS, ...RESEARCH_AGENT_TOOLS],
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
  /https?:\/\/|\bbrowse\b|\bscrape\b|\bweb\b|search online|look up|\burl\b|website|\bpages?\b|crawl|research|investigate|find out|learn about|look into|check online/i;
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
  /** Number of tools behind find_tool/call_tool discovery. */
  discoverableCount: number;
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
  /** Trigger labels from previous requests to carry forward for follow-up messages. */
  previousTriggers?: string[];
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

  // Carry forward triggers from previous requests when the current message
  // didn't match any triggers on its own (e.g. "dig more", "continue").
  // This prevents follow-up messages from losing specialized tool access.
  if (triggersFired.length === 0 && opts?.previousTriggers?.length) {
    const carriedLabels = new Set(opts.previousTriggers);
    for (const trigger of TOOL_TRIGGERS) {
      if (carriedLabels.has(trigger.label)) {
        triggersFired.push(trigger.label);
        for (const tool of trigger.tools) {
          if (!addedNames.has(tool.name)) {
            tools.push(tool);
            addedNames.add(tool.name);
          }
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

  // Filter out discoverable tools — reachable via find_tool/call_tool
  const loadedTools = tools.filter(t => !DISCOVERABLE_TOOL_NAMES.has(t.name));

  // Remote models have large contexts — raise cap to 24.
  const MAX_TOOLS = isRemote ? 24 : 16;
  if (loadedTools.length > MAX_TOOLS) {
    loadedTools.length = MAX_TOOLS;
  }

  return {
    tools: loadedTools,
    triggersFired,
    mcpToolsCount: mcpTools.length,
    toolCap: MAX_TOOLS,
    discoverableCount: DISCOVERABLE_TOOL_NAMES.size,
  };
}
