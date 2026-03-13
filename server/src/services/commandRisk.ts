import type { RiskTier } from "../types/index.js";

// Risk classification for approval decisions
export const RISK_TIERS: Record<string, RiskTier> = {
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
  internet_search: "read",
  search_tool_results: "read",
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
  batch_commands: "execute",
};

// Read-only commands that are safe to auto-approve (no approval prompt)
export const SAFE_COMMAND_PATTERNS = [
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
  /^\s*curl\s+(-[sS]\w*\s+)*(https?:\/\/)/,  // curl -s URL (read-only fetch)
  /^\s*wget\s+(-q\w*\s+)*--spider\s/,  // wget --spider (check only, no download)
];

// Destructive command patterns for risk tier escalation
export const DESTRUCTIVE_PATTERNS = [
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

  // batch_commands: check all commands — destructive if any destructive, read if all safe
  if (toolName === "batch_commands" && Array.isArray(args?.commands)) {
    const cmds = (args.commands as unknown[]).map(String);
    if (cmds.some((c) => DESTRUCTIVE_PATTERNS.some((p) => p.test(c)))) {
      return "destructive";
    }
    if (cmds.every((c) => SAFE_COMMAND_PATTERNS.some((p) => p.test(c)))) {
      return "read";
    }
    return "execute";
  }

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
