import type { ToolDefinition } from "../../types/index.js";
import { buildSshPattern } from "../ssh/sshTriggerBuilder.js";
import { getMcpTools } from "../mcp/mcpToolAdapter.js";
import { getDisabledTools } from "../../config/builtinToolState.js";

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
  MODEL_INSTALL_TOOLS,
  PROJECT_MANAGEMENT_TOOLS,
} from "../../config/toolDefinitions.js";

/**
 * Members of CORE_TOOL_DEFINITIONS that are NOT injected by default and
 * only land in the per-request surface when a specific trigger fires.
 *
 * `write_files`: small/weak coders (notably Qwen3-Coder-480B) confuse it
 * with `write_file` and emit a `write_files`-shaped `[{path, content}, …]`
 * payload inside `write_file`'s `content: string` field, silently
 * corrupting the file. Gating behind a multi-file intent regex keeps the
 * single-file path uncontested. `find_tool`/`call_tool` still expose
 * `write_files` because they read CORE_TOOL_DEFINITIONS directly.
 */
const TRIGGER_GATED_CORE_TOOLS = new Set<string>(["write_files"]);

const WRITE_FILES_TOOLS = CORE_TOOL_DEFINITIONS.filter((t) => t.name === "write_files");

// Memory tools are always available (not gated behind keywords).
// The system prompt instructs the model when to use them proactively.
const ALWAYS_ON_TOOLS: ToolDefinition[] = [
  ...CORE_TOOL_DEFINITIONS.filter((t) => !TRIGGER_GATED_CORE_TOOLS.has(t.name)),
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
  "download_media",
  "download_file",
  "get_system_info",
  "check_llama_updates",
  "generate_network_diagram",
]);

export {
  getRiskTier,
  needsApproval,
} from "./commandRisk.js";

// Re-export extracted modules so existing imports from toolRouter.js keep working
export { getSshHostAliases } from "../ssh/sshTriggerBuilder.js";
import { initSshHostTriggers as _initSshHostTriggers } from "../ssh/sshTriggerBuilder.js";

/**
 * Initialize SSH host aliases, binding the TOOL_TRIGGERS array so callers
 * don't need to pass it explicitly (preserves the original zero-arg API).
 */
export function initSshHostTriggers(): Promise<void> {
  return _initSshHostTriggers(TOOL_TRIGGERS);
}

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
  {
    label: "model-install",
    pattern:
      /\b(install|download|tune|swap|activate|switch\s+to)\b[^.]*\b(model|gguf|llama|qwen|mistral|gemma|deepseek|phi|granite|quant)\b|\b(qwen|llama|mistral|gemma|deepseek|phi|granite)[-_\s]?\d/i,
    tools: MODEL_INSTALL_TOOLS,
  },
  {
    // Multi-file intent — surfaces `write_files` (the batch writer). Keep
    // the pattern narrow: only fire on phrases that clearly mean ≥2 files
    // simultaneously, so single-file edits don't trip it and reintroduce
    // the write_file/write_files confusion in weak coders.
    label: "multi-file",
    pattern:
      /\b(?:multiple|several|each)\s+files?\b|\bmulti[-_\s]?file\b|\bscaffold\b|\bproject\s+(?:scaffold|template|skeleton)\b|\b(?:rewrite|create|generate|write)\s+(?:all\s+)?(?:these|the)\s+files?\b|\b(?:rewrite|create|generate|write)\s+\d+\s+files?\b|\bbatch\s+(?:write|create|edit)\b/i,
    tools: WRITE_FILES_TOOLS,
  },
  {
    // Project management — fires whenever the user mentions project, scripts,
    // tracked files, cwd, renaming, or syncing. The system prompt's "## Linked
    // Project" block lists all 11 tools by name so the model can also reach
    // them via find_tool/call_tool when no trigger keyword fires.
    label: "project-management",
    pattern:
      /\b(project|tracked\s+files?|cwd|working\s+directory|untrack|sync\s+(?:project|files?)|scripts?\s+(?:list|tab)?|rename\s+(?:script|file|project)|delete\s+(?:script|file)|move\s+(?:script|file))\b/i,
    tools: PROJECT_MANAGEMENT_TOOLS,
  },
];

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

  // Filter out disabled tools (defense-in-depth; UI-enforced non-toggleability is primary)
  const disabled = getDisabledTools();
  const filteredTools = loadedTools.filter((t) => {
    if (ALWAYS_ON_TOOL_NAMES.has(t.name)) return true;
    return !disabled.has(t.name);
  });

  // Remote models have large contexts — raise cap to 24.
  // Local cap bumped 16 → 18 on 2026-05-11 to preserve the previous
  // keyword-routing headroom after `write_files` joined CORE (Phase E of the
  // multi-step finish-rate roadmap). Adjust this and the test expectations
  // together if you tune again.
  const MAX_TOOLS = isRemote ? 24 : 18;
  if (filteredTools.length > MAX_TOOLS) {
    filteredTools.length = MAX_TOOLS;
  }

  return {
    tools: filteredTools,
    triggersFired,
    mcpToolsCount: mcpTools.length,
    toolCap: MAX_TOOLS,
    discoverableCount: DISCOVERABLE_TOOL_NAMES.size,
  };
}
