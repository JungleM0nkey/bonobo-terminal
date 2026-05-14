import data from "../../../data/tool-definitions.json" with { type: "json" };
import type { ToolDefinition, ToolCategory } from "../../types/index.js";

const ALL: ToolDefinition[] = data.tools as ToolDefinition[];

/** Flat list of every built-in tool definition. Single source of truth. */
export const ALL_TOOL_DEFINITIONS: ToolDefinition[] = ALL;

// ---------------------------------------------------------------------------
// Back-compat per-bucket named exports — derived from ALL_TOOL_DEFINITIONS.
// These mirror the EXISTING bucket names that the only out-of-loader consumer
// (`services/tools/chainPlanExtractor.ts:6` — `import * as toolDefs`) iterates
// via `Object.values(toolDefs)`. Names map to legacy JSON parent keys, which
// are coarser than the new `category` enum — filter predicates handle the
// fan-in.
//
// PHASE 2 (separate PR within 14 days of this PR's merge): drop these and
// update chainPlanExtractor to import ALL_TOOL_DEFINITIONS directly. See
// docs/superpowers/specs/2026-04-23-builtin-tool-annotations-design.md §9.
// ---------------------------------------------------------------------------

const byCategory = (cat: ToolCategory) => ALL.filter((t) => t.category === cat);
// byName preserves the argument order (NOT ALL's order). Some legacy callers
// in this file rely on the result order matching the argument list — e.g.
// CODE_SEARCH_TOOLS expects search_code first because the toolRouter cap
// drops the tail when 16+ tools accumulate.
const byName = (...names: string[]) => {
  const byKey = new Map(ALL.map((t) => [t.name, t]));
  return names.map((n) => byKey.get(n)).filter((t): t is ToolDefinition => t !== undefined);
};

// CORE_TOOL_DEFINITIONS, META_TOOLS, WEB_TOOLS use explicit byName(...) lists
// that mirror the EXACT set the legacy JSON parent keys exposed (data.core /
// data.meta / data.web) — NOT the new `category` enum membership. The legacy
// buckets were narrower than the new categories (e.g. data.core had 8 tools
// including add_script_to_project, while category="shell" only has 3). The
// existing toolRouter tests assert on the legacy bucket contents — preserving
// those names here is the back-compat contract.
export const CORE_TOOL_DEFINITIONS = byName(
  "exec_command", "read_terminal", "read_file", "write_file", "write_files",
  "web_scrape", "query_url", "exec_script", "add_script_to_project",
);
export const MEMORY_TOOLS         = byCategory("memory");
export const RUN_CODE_TOOLS       = byName("run_code");
export const META_TOOLS           = byName("find_tool", "call_tool", "exec_tool_chain", "update_progress");
// CODE_SEARCH_TOOLS uses explicit byName(...) to preserve the legacy
// data.codeSearch ordering ([search_code, find_files, ...]). The 16-tool router
// cap drops the tail when triggers fire, and toolRouter tests assert that
// `search_code` survives the cap — alphabetical sort within the category would
// promote `find_files`/`list_symbols` instead and break that contract.
export const CODE_SEARCH_TOOLS    = byName("search_code", "find_files", "search_code_structural", "list_symbols");
export const WEB_TOOLS            = byName("web_crawl", "internet_search", "search_web_index");
export const TOOL_RESULT_TOOLS    = byName("search_tool_results");
export const DOWNLOAD_TOOLS       = byName("download_file", "download_media");
export const DEVIANTART_TOOLS: ToolDefinition[] = [];  // empty placeholder retained
export const YOUTUBE_TOOLS:    ToolDefinition[] = [];  // empty placeholder retained
export const SSH_TOOLS            = byCategory("ssh");
export const SYSTEM_INFO_TOOLS    = byName("get_system_info");
export const LLAMA_UPDATE_TOOLS   = byName("check_llama_updates");
export const BROWSER_TOOLS        = byName("browse_web");
export const VIDEO_TOOLS          = byName("generate_video");
export const DIAGRAM_TOOLS        = byName("generate_network_diagram");
export const MCP_TOOLS            = byName("discover_tools", "connect_mcp_server");
export const KNOWLEDGE_TOOLS      = byName("search_knowledge");
export const SUB_AGENT_TOOLS      = byName("analyze_image");
export const RESEARCH_AGENT_TOOLS = byName("delegate_research");
// MODEL_INSTALL_TOOLS uses explicit byName(...) order: the macro fires first
// since it covers most user intents end-to-end; swap is the second most common
// standalone intent; auto_tune + pick_optimal_quant are recoverable via
// find_tool when the 16-tool router cap drops them (see toolRouter.test.ts).
// resolve_model_query lives at the END so it's the most droppable under the
// 16-tool router cap — it's read-tier, auto-approved, and always reachable
// via find_tool. The macro + swap are higher priority because they cover
// the common user intents end-to-end.
export const MODEL_INSTALL_TOOLS  = byName(
  "install_model_for_hardware",
  "swap_active_model",
  "auto_tune_preset",
  "pick_optimal_quant",
  "resolve_model_query",
);
// Project management — always-on so the model can manage the conversation's
// linked project without keyword triggers. Order is intentional: get/update
// first (most-used), then file ops, then sync (most expensive).
export const PROJECT_MANAGEMENT_TOOLS = byName(
  "get_project_info",
  "update_project",
  "set_project_cwd",
  "rename_project_script",
  "update_project_script",
  "delete_project_script",
  "add_file_to_project",
  "move_project_file",
  "untrack_project_file",
  "delete_project_file",
  "sync_project_files",
);
