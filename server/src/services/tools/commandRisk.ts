import type { RiskTier } from "../../types/index.js";
import { isOcliReadOnlyActive } from "./cliToolLayer.js";
import { lookupMcpAnnotationTier } from "../mcp/mcpAnnotationTier.js";

/** Curl flags that indicate data mutation — reject auto-approval if any are present */
const CURL_WRITE_FLAGS = /(?:\s-[a-zA-Z]*[XdFToO]\b|\s--(?:request|data(?:-\w+)?|form|upload-file|output)\b)/;

/**
 * Default risk tier applied to MCP tools whose names are not explicitly mapped in RISK_TIERS.
 * Matches the chain-executor's existing inner-call default. Set to "execute" so the standard
 * approval prompt fires once per call. Annotation-derived tiers (P1 — see
 * docs/superpowers/specs/2026-04-23-mcp-default-tier-fix-design.md §9) may override.
 */
export const MCP_UNKNOWN_DEFAULT_TIER: RiskTier = "execute";

// Risk classification for approval decisions
export const RISK_TIERS: Record<string, RiskTier> = {
  read_terminal: "read",
  read_file: "read",
  search_code: "read",
  find_files: "read",
  search_code_structural: "read",
  list_symbols: "read",
  web_scrape: "read",
  query_url: "read",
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
  save_memory: "read",
  update_progress: "read",
  write_file: "write",
  write_files: "write",
  connect_mcp_server: "execute",
  ssh_write_file: "write",
  ssh_disconnect: "write",
  add_script_to_project: "write",
  // Project management — operate on the conversation's linked project.
  get_project_info: "read",
  update_project: "write",
  set_project_cwd: "write",
  rename_project_script: "write",
  update_project_script: "write",
  delete_project_script: "write",
  add_file_to_project: "write",
  move_project_file: "write",
  untrack_project_file: "write",
  // delete_project_file removes the file on disk; sync_project_files walks
  // the cwd and mutates many rows + reads file content — bumped accordingly.
  delete_project_file: "destructive",
  sync_project_files: "execute",
  exec_command: "execute",
  exec_script: "execute",
  browse_web: "execute",
  ssh_connect: "execute",
  ssh_run: "execute",
  ssh_script: "execute",
  ssh_tunnel: "execute",
  download_file: "execute",
  download_media: "execute",
  generate_video: "execute",
  run_code: "execute",
  find_tool: "read",
  call_tool: "execute",
  exec_tool_chain: "execute",
  analyze_image: "read",
  // Install pipeline tools. install_model_for_hardware is "destructive" rather
  // than "write" because the macro runs a 10+ minute pipeline that downloads
  // multi-GB files, swaps the active llama-server, and writes preset overrides
  // — the "write" approval badge would understate the blast radius.
  install_model_for_hardware: "destructive",
  resolve_model_query: "read",
  pick_optimal_quant: "read",
  auto_tune_preset: "write",
  swap_active_model: "execute",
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
  // ocli discovery (read-only)
  /^\s*ocli\s+commands(\s|$)/,                         // ocli commands --query "..."
  /^\s*ocli\s+profiles\s+list\s*$/,                     // ocli profiles list
  /^\s*ocli\s+profiles\s+show(\s|$)/,                   // ocli profiles show <name>
  /^\s*ocli\s+use\s+[a-zA-Z0-9_-]+\s*$/,               // ocli use <profile>
  /^\s*ocli\s+--version\s*$/,                            // ocli --version
  /^\s*ocli\s+\w+\s+--help\s*$/,                        // ocli <command> --help
  // mcp2cli discovery (read-only) — URL must contain ://
  /^\s*mcp2cli\s+--mcp\s+\S+:\/\/\S+\s+--list\s*$/,                                       // mcp2cli --mcp <url> --list
  /^\s*mcp2cli\s+--mcp\s+\S+:\/\/\S+\s+--transport\s+(auto|sse|streamable)\s+--list\s*$/,  // mcp2cli --mcp <url> --transport <t> --list
  /^\s*mcp2cli\s+--mcp\s+\S+:\/\/\S+\s+--list-resources\s*$/,                              // mcp2cli --mcp <url> --list-resources
  /^\s*mcp2cli\s+--mcp\s+\S+:\/\/\S+\s+--list-prompts\s*$/,                                // mcp2cli --mcp <url> --list-prompts
  /^\s*mcp2cli\s+--mcp\s+\S+:\/\/\S+\s+[a-zA-Z0-9_-]+\s+--help\s*$/,                      // mcp2cli --mcp <url> <tool> --help
  /^\s*mcp2cli\s+--version\s*$/,                                                             // mcp2cli --version
  /^\s*mcp2cli\s+--session-list\s*$/,                                                        // mcp2cli --session-list
];

// Destructive command patterns for risk tier escalation
export const DESTRUCTIVE_PATTERNS = [
  /\brm\s+(-\w*[rf]\w*\s+|--recursive|--force)/i,
  /\brm\s+-\w*r\w*f/i,
  /(?:^|[;&|]\s*)rm\s+(\S+\s+)*\S*[*?]\S*/i, // rm with glob patterns (rm *, rm *.txt, rm -f *)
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
 *
 * The optional `_annotationLookup` parameter overrides `lookupMcpAnnotationTier`
 * for unit-test injection only — do NOT pass it in production code.
 */
export function getRiskTier(
  toolName: string,
  args?: Record<string, unknown>,
  _annotationLookup?: (name: string) => RiskTier | undefined,
): RiskTier {
  const annotationLookup = _annotationLookup ?? lookupMcpAnnotationTier;
  // Priority order (highest first):
  //   1. Operator's hand-coded RISK_TIERS entry (always wins)
  //   2. MCP annotation tier (only when server trustAnnotations and the
  //      annotation has a tier signal — see mcpAnnotationTier semantics)
  //   3. Platform default MCP_UNKNOWN_DEFAULT_TIER ("execute")
  const baseTier =
    RISK_TIERS[toolName] ??
    annotationLookup(toolName) ??
    MCP_UNKNOWN_DEFAULT_TIER;

  // call_tool: delegate risk to the inner tool (max 1 level, no recursion).
  // Only used by call_tool — skipApproval in executeTool handles the approval gate.
  if (toolName === "call_tool" && args?.tool_name) {
    const innerTool = String(args.tool_name);
    if (innerTool === "call_tool") return "execute"; // prevent infinite recursion
    const innerArgs = (args.args as Record<string, unknown>) ?? {};
    return getRiskTier(innerTool, innerArgs, _annotationLookup);
  }

  // set_project_cwd escalates to "destructive" when move_directory=true —
  // it performs an `mv` on the project's root directory on disk. Without the
  // bump, a user who auto-approves "write"-tier tools would have a directory
  // rename happen silently.
  if (toolName === "set_project_cwd" && args?.move_directory === true) {
    return "destructive";
  }

  // exec_script commands-mode: check each command individually
  // (all-safe → read, any-destructive → destructive, mixed → execute)
  if (toolName === "exec_script" && Array.isArray(args?.commands) && (args.commands as unknown[]).length > 0) {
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
    // Multiline commands bypass single-line safe/destructive patterns — the shell
    // treats \n as a command separator, so "ls\nrm -rf /" would match SAFE on line 1
    // and slip through. Bail to the base tier for any command containing newlines.
    if (cmdArg.includes("\n")) {
      return baseTier;
    }

    // Escalate to "destructive" if command matches dangerous patterns
    if (DESTRUCTIVE_PATTERNS.some((p) => p.test(cmdArg))) {
      return "destructive";
    }

    // Reject curl commands with write-capable flags regardless of position
    if (/^\s*curl\b/.test(cmdArg) && CURL_WRITE_FLAGS.test(cmdArg)) {
      return "execute";
    }

    // Downgrade to "read" if command is a safe read-only command
    if ((toolName === "exec_command" || toolName === "ssh_run") && SAFE_COMMAND_PATTERNS.some((p) => p.test(cmdArg))) {
      return "read";
    }

    // Dynamic auto-approval: ocli API commands when active profile is read-only.
    if (toolName === "exec_command" && /^\s*ocli\s+\w+/.test(cmdArg) && isOcliReadOnlyActive()) {
      return "read";
    }
  }

  return baseTier;
}

/**
 * Check if a tool needs user approval before execution.
 * When args are provided, safe commands (like `ls`) can be auto-approved.
 * Unknown built-in tools default to read tier (auto-approved). Unknown MCP
 * tools (any `mcp_*` name not in RISK_TIERS) require approval — see
 * MCP_UNKNOWN_DEFAULT_TIER. The function body is the source of truth.
 */
export function needsApproval(toolName: string, args?: Record<string, unknown>): boolean {
  // MCP tools: consult the full priority chain (RISK_TIERS → annotation → default).
  // A trusted server's readOnlyHint:true resolves to "read" → no prompt.
  // Anything else falls through to MCP_UNKNOWN_DEFAULT_TIER ("execute") → prompt.
  if (toolName.startsWith("mcp_")) {
    const tier = getRiskTier(toolName, args);
    return tier !== "read";
  }
  // Unknown built-in tools default to auto-approved (read tier).
  if (!(toolName in RISK_TIERS)) return false;
  const tier = getRiskTier(toolName, args);
  return tier !== "read";
}
