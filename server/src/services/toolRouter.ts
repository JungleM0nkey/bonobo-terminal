import type { RiskTier, ToolDefinition } from "../types/index.js";
import { mcpClient } from "./mcpClient.js";
import type { McpToolInfo } from "./mcpClient.js";

// Risk classification for approval decisions
const RISK_TIERS: Record<string, RiskTier> = {
  read_terminal: "read",
  read_file: "read",
  get_working_directory: "read",
  search_code: "read",
  find_files: "read",
  search_code_structural: "read",
  list_symbols: "read",
  web_scrape: "read",
  web_search: "read",
  web_crawl: "read",
  discover_tools: "read",
  search_memory: "read",
  search_web_index: "read",
  ssh_list_connections: "read",
  ssh_read_file: "read",
  mcp_airis_airis_find: "read",
  mcp_airis_airis_schema: "read",
  mcp_airis_airis_exec: "execute",
  save_memory: "write",
  write_file: "write",
  ssh_write_file: "write",
  ssh_disconnect: "write",
  exec_command: "execute",
  browse_web: "execute",
  ssh_connect: "execute",
  ssh_run: "execute",
  ssh_tunnel: "execute",
  download_file: "execute",
};

// Read-only commands that are safe to auto-approve (no approval prompt)
const SAFE_COMMAND_PATTERNS = [
  /^\s*ls(\s|$)/,
  /^\s*ll(\s|$)/,
  /^\s*la(\s|$)/,
  /^\s*dir(\s|$)/,
  /^\s*cat(\s|$)/,
  /^\s*head(\s|$)/,
  /^\s*tail(\s|$)/,
  /^\s*less(\s|$)/,
  /^\s*more(\s|$)/,
  /^\s*pwd\s*$/,
  /^\s*echo(\s|$)/,
  /^\s*wc(\s|$)/,
  /^\s*file(\s|$)/,
  /^\s*stat(\s|$)/,
  /^\s*which(\s|$)/,
  /^\s*whereis(\s|$)/,
  /^\s*whoami\s*$/,
  /^\s*hostname\s*$/,
  /^\s*date(\s|$)/,
  /^\s*uname(\s|$)/,
  /^\s*env\s*$/,
  /^\s*printenv(\s|$)/,
  /^\s*df(\s|$)/,
  /^\s*du(\s|$)/,
  /^\s*free(\s|$)/,
  /^\s*uptime\s*$/,
  /^\s*id(\s|$)/,
  /^\s*groups(\s|$)/,
  /^\s*tree(\s|$)/,
  /^\s*find(\s|$)/,
  /^\s*fd(\s|$)/,
  /^\s*fdfind(\s|$)/,
  /^\s*rg(\s|$)/,
  /^\s*grep(\s|$)/,
  /^\s*egrep(\s|$)/,
  /^\s*fgrep(\s|$)/,
  /^\s*ag(\s|$)/,
  /^\s*diff(\s|$)/,
  /^\s*md5sum(\s|$)/,
  /^\s*sha256sum(\s|$)/,
  /^\s*realpath(\s|$)/,
  /^\s*basename(\s|$)/,
  /^\s*dirname(\s|$)/,
  /^\s*readlink(\s|$)/,
  /^\s*type(\s|$)/,
  /^\s*git\s+(status|log|diff|show|branch|tag|remote|stash\s+list)(\s|$)/,
  /^\s*git\s+ls-files(\s|$)/,
  /^\s*npm\s+ls(\s|$)/,
  /^\s*bun\s+pm\s+ls(\s|$)/,
  /^\s*python3?\s+--version\s*$/,
  /^\s*node\s+--version\s*$/,
  /^\s*bun\s+--version\s*$/,
  /^\s*rustc\s+--version\s*$/,
  /^\s*go\s+version\s*$/,
];

// Destructive command patterns for risk tier escalation
const DESTRUCTIVE_PATTERNS = [
  /\brm\s+(-\w*[rf]\w*\s+|--recursive|--force)/i,
  /\brm\s+-\w*r\w*f/i,
  /\brmdir\b/i,
  /\bmkfs\b/i,
  /\bformat\b/i,
  /\bdd\s+.*\bof=/i,
  /\bDROP\s+(TABLE|DATABASE|SCHEMA|INDEX)\b/i,
  /\bTRUNCATE\s+TABLE\b/i,
  /\bDELETE\s+FROM\b.*\bWHERE\b/i,
  /\bgit\s+push\s+.*--force\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-\w*f/i,
  /\bchmod\s+777\b/i,
  /\bchown\s+-R\b/i,
  /\bshred\b/i,
  /\bwipe\b/i,
  /\b:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;/i, // fork bomb
  /\b>\s*\/dev\/sd[a-z]\b/i,
];

// Core tools — always loaded
export const CORE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "exec_command",
    description: "Execute a shell command in the terminal sandbox.",
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "Shell command",
        },
        timeout_ms: {
          type: "integer",
          description: "Timeout ms (default: 30000)",
        },
      },
      required: ["command"],
    },
    riskTier: "execute",
  },
  {
    name: "read_terminal",
    description: "Read terminal scrollback (up to 500 lines).",
    parameters: {
      type: "object",
      properties: {
        lines: {
          type: "integer",
          description: "Lines to read (default: 50, max: 500)",
        },
        last_n_commands: {
          type: "integer",
          description: "Return last N command blocks instead",
        },
      },
    },
    riskTier: "read",
  },
  {
    name: "read_file",
    description: "Read file contents.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File path",
        },
        max_lines: {
          type: "integer",
          description: "Max lines (default: 200)",
        },
      },
      required: ["path"],
    },
    riskTier: "read",
  },
  {
    name: "write_file",
    description: "Write content to a file.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File path",
        },
        content: {
          type: "string",
          description: "Content to write",
        },
      },
      required: ["path", "content"],
    },
    riskTier: "write",
  },
  {
    name: "get_working_directory",
    description: "Get current working directory.",
    parameters: {
      type: "object",
      properties: {},
    },
    riskTier: "read",
  },
  {
    name: "web_scrape",
    description:
      "Fetch any web page and convert it to readable Markdown. Use this when you need to read articles, documentation, blog posts, or any URL the user provides. You have full internet access.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Full URL to scrape (must start with http:// or https://)",
        },
      },
      required: ["url"],
    },
    riskTier: "read",
  },
  {
    name: "web_search",
    description:
      "Search the web for information by asking a question about a specific URL. Use this when the user asks you to research something, find current information, or look up facts online. You have full internet access.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "URL to query",
        },
        question: {
          type: "string",
          description: "Question to answer about the page content",
        },
      },
      required: ["url", "question"],
    },
    riskTier: "read",
  },
];

// Code search tools — loaded when message mentions search/find/code
const CODE_SEARCH_TOOLS: ToolDefinition[] = [
  {
    name: "search_code",
    description: "Search file contents with ripgrep (regex, filtering, context).",
    parameters: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "Regex pattern",
        },
        path: {
          type: "string",
          description: "Search path (default: workspace root)",
        },
        mode: {
          type: "string",
          enum: ["content", "files", "count"],
          description: "Output: files|content|count (default: files)",
        },
        file_type: {
          type: "string",
          description: "Language filter (e.g. ts, py)",
        },
        glob: {
          type: "string",
          description: "File glob filter",
        },
        context_lines: {
          type: "integer",
          description: "Context lines (default: 2)",
        },
        case_insensitive: { type: "boolean", description: "Case-insensitive" },
        word_match: { type: "boolean", description: "Whole words only" },
        fixed_string: {
          type: "boolean",
          description: "Literal text, not regex",
        },
        multiline: { type: "boolean", description: "Cross-line matching" },
        max_results: {
          type: "integer",
          description: "Max results (default: 50)",
        },
      },
      required: ["pattern"],
    },
    riskTier: "read",
  },
  {
    name: "find_files",
    description: "Find files by name or glob pattern.",
    parameters: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "Filename pattern (regex or glob with glob_mode)",
        },
        path: {
          type: "string",
          description: "Search path (default: workspace root)",
        },
        glob_mode: { type: "boolean", description: "Use glob matching" },
        extension: {
          type: "string",
          description: "Extension filter (e.g. ts, py)",
        },
        type: {
          type: "string",
          enum: ["file", "directory", "symlink"],
          description: "Type filter (default: file)",
        },
        max_depth: {
          type: "integer",
          description: "Max depth (default: 10)",
        },
        max_results: {
          type: "integer",
          description: "Max results (default: 50)",
        },
      },
      required: ["pattern"],
    },
    riskTier: "read",
  },
  {
    name: "search_code_structural",
    description: "Search code by AST pattern via ast-grep. Use $VAR for single nodes, $$$ for multiple.",
    parameters: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "AST pattern ($VAR=single, $$$=multiple)",
        },
        language: {
          type: "string",
          description: "Language (e.g. ts, py, go)",
        },
        path: {
          type: "string",
          description: "Search path (default: workspace root)",
        },
        max_results: {
          type: "integer",
          description: "Max results (default: 30)",
        },
      },
      required: ["pattern", "language"],
    },
    riskTier: "read",
  },
  {
    name: "list_symbols",
    description: "List symbols (functions, classes, types) via ctags.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File or directory path",
        },
        kind: {
          type: "string",
          enum: ["function", "class", "method", "type", "variable", "all"],
          description: "Kind filter (default: all)",
        },
        language: {
          type: "string",
          description: "Language filter (e.g. TypeScript)",
        },
        max_results: {
          type: "integer",
          description: "Max results (default: 100)",
        },
      },
      required: ["path"],
    },
    riskTier: "read",
  },
];

// Memory tools — loaded when message mentions recall/remember/history
const MEMORY_TOOLS: ToolDefinition[] = [
  {
    name: "save_memory",
    description: "Store knowledge for future recall.",
    parameters: {
      type: "object",
      properties: {
        content: {
          type: "string",
          description: "Knowledge to save",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Categorization tags",
        },
        source: {
          type: "string",
          description: "Origin (e.g. user, file, command)",
        },
      },
      required: ["content"],
    },
    riskTier: "write",
  },
  {
    name: "search_memory",
    description: "Search saved knowledge and past conversations.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query",
        },
        limit: {
          type: "integer",
          description: "Max results (default: 10)",
        },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
  {
    name: "search_web_index",
    description: "Search previously scraped web content in local index.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query",
        },
        limit: {
          type: "integer",
          description: "Max results (default: 10)",
        },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];

// Web & MCP tools — loaded when message mentions URLs, browse, scrape, research, etc.
// Note: web_scrape and web_search are now in CORE_TOOL_DEFINITIONS (always available).
const WEB_TOOLS: ToolDefinition[] = [
  {
    name: "web_crawl",
    description:
      "Crawl a website by following links from a starting URL. Use this when you need to index or explore multiple pages on the same site. Returns Markdown content from each page discovered.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Starting URL",
        },
        max_depth: {
          type: "integer",
          description: "Link depth (default: 1)",
        },
        max_pages: {
          type: "integer",
          description: "Max pages (default: 5)",
        },
      },
      required: ["url"],
    },
    riskTier: "read",
  },
  {
    name: "discover_tools",
    description:
      "List all available tools from connected MCP servers. Use this when you need to find what capabilities are available beyond your core tools.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Filter by name or description",
        },
      },
    },
    riskTier: "read",
  },
];

// Download tool — loaded when message mentions download/fetch/save/pull/gguf/model
const DOWNLOAD_TOOLS: ToolDefinition[] = [
  {
    name: "download_file",
    description:
      "Download a file from a URL to the local Downloads directory. Supports parallel chunked downloads with resume for large files (models, datasets). The user can track progress in the Downloads tab.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Full URL to the file (must start with http:// or https://)",
        },
        filename: {
          type: "string",
          description: "Optional filename override (default: derived from URL)",
        },
      },
      required: ["url"],
    },
    riskTier: "execute",
  },
];

// Browser tools — loaded when message mentions browse/interact/click/form
const BROWSER_TOOLS: ToolDefinition[] = [
  {
    name: "browse_web",
    description: "Browse web pages interactively. Call 'snapshot' first to get element refs (@e1, @e2), then use them: 'click @e1', 'fill @e2 text'. Start with 'open URL'.",
    parameters: {
      type: "object",
      properties: {
        commands: {
          type: "array",
          items: { type: "string" },
          description: "Agent-browser commands (e.g. 'open URL', 'click @e1')",
        },
      },
      required: ["commands"],
    },
    riskTier: "execute",
  },
];

// SSH tools — loaded when message mentions ssh/remote/server/tunnel
const SSH_TOOLS: ToolDefinition[] = [
  {
    name: "ssh_connect",
    description: "Connect to remote host via SSH.",
    parameters: {
      type: "object",
      properties: {
        host: {
          type: "string",
          description: "Hostname or IP",
        },
        user: {
          type: "string",
          description: "Username (default: current user)",
        },
        port: {
          type: "integer",
          description: "Port (default: 22)",
        },
        password: {
          type: "string",
          description: "Password (prefer key-based auth)",
        },
        key_path: {
          type: "string",
          description: "Private key path",
        },
        use_agent: {
          type: "boolean",
          description: "Use SSH agent (default: true)",
        },
      },
      required: ["host"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_run",
    description: "Run command on remote SSH host.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
        command: {
          type: "string",
          description: "Remote command",
        },
        timeout_ms: {
          type: "integer",
          description: "Timeout ms (default: 30000)",
        },
      },
      required: ["connection_id", "command"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_read_file",
    description: "Read file on remote host via SSH.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
        remote_path: {
          type: "string",
          description: "Remote file path",
        },
      },
      required: ["connection_id", "remote_path"],
    },
    riskTier: "read",
  },
  {
    name: "ssh_write_file",
    description: "Write file on remote host via SSH.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
        remote_path: {
          type: "string",
          description: "Remote file path",
        },
        content: {
          type: "string",
          description: "Content to write",
        },
      },
      required: ["connection_id", "remote_path", "content"],
    },
    riskTier: "write",
  },
  {
    name: "ssh_tunnel",
    description: "Create SSH port-forwarding tunnel.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
        local_port: {
          type: "integer",
          description: "Local port",
        },
        remote_host: {
          type: "string",
          description: "Remote host (default: 127.0.0.1)",
        },
        remote_port: {
          type: "integer",
          description: "Remote port",
        },
      },
      required: ["connection_id", "local_port", "remote_port"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_list_connections",
    description: "List active SSH connections.",
    parameters: {
      type: "object",
      properties: {},
    },
    riskTier: "read",
  },
  {
    name: "ssh_disconnect",
    description: "Close SSH connection and its tunnels.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
      },
      required: ["connection_id"],
    },
    riskTier: "write",
  },
];

// Keyword patterns for dynamic tool loading
const TOOL_TRIGGERS: Array<{
  pattern: RegExp;
  tools: ToolDefinition[];
}> = [
  {
    pattern:
      /find|search|grep|where|locate|definition|function|class|import|struct|method|symbol|pattern|codebase/i,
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
      /download|fetch.*file|save.*file|pull.*model|\.gguf|\.safetensors|huggingface\.co.*resolve/i,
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
 * Check if a tool needs user approval before execution.
 * When args are provided, safe commands (like `ls`) can be auto-approved.
 * Unknown tools default to read tier (auto-approved, e.g. MCP tools).
 */
export function needsApproval(toolName: string, args?: Record<string, unknown>): boolean {
  // Unknown tools default to auto-approved (read tier)
  if (!(toolName in RISK_TIERS)) return false;
  const tier = getRiskTier(toolName, args);
  return tier !== "read";
}

/**
 * Get the risk tier for a given tool name.
 * For exec_command, checks if the command is safe (downgrade to read)
 * or destructive (escalate to destructive).
 */
export function getRiskTier(
  toolName: string,
  args?: Record<string, unknown>
): RiskTier {
  const baseTier = RISK_TIERS[toolName] ?? "execute";

  const cmdArg =
    (toolName === "exec_command" && args?.command) ? String(args.command) :
    (toolName === "ssh_run" && args?.command) ? String(args.command) :
    null;

  if (cmdArg) {
    // Escalate to "destructive" if command matches dangerous patterns
    if (DESTRUCTIVE_PATTERNS.some((p) => p.test(cmdArg))) {
      return "destructive";
    }

    // Downgrade to "read" if command is a safe read-only command
    if (toolName === "exec_command" && SAFE_COMMAND_PATTERNS.some((p) => p.test(cmdArg))) {
      return "read";
    }
  }

  return baseTier;
}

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

  return tools;
}

export { CODE_SEARCH_TOOLS, MEMORY_TOOLS, SSH_TOOLS, WEB_TOOLS, BROWSER_TOOLS, DOWNLOAD_TOOLS };
