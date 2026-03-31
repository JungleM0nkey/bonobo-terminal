/** Tool group constants and categorization logic (extracted from StatusBar). */

export const CORE_TOOLS = new Set([
  "exec_command", "read_terminal", "read_file", "write_file", "get_working_directory",
  "batch_commands",
]);

export const TOOL_GROUPS: Record<string, { label: string; color: string; tools: string[] }> = {
  search: {
    label: "search",
    color: "blue",
    tools: ["search_code", "find_files", "search_code_structural", "list_symbols"],
  },
  memory: {
    label: "memory",
    color: "violet",
    tools: ["save_memory", "search_memory"],
  },
  web: {
    label: "web",
    color: "cyan",
    tools: ["web_scrape", "query_url", "web_crawl", "internet_search", "search_web_index"],
  },
  download: {
    label: "download",
    color: "yellow",
    tools: ["download_file", "download_youtube", "download_deviantart"],
  },
  mcp: {
    label: "mcp",
    color: "grape",
    tools: ["discover_tools", "connect_mcp_server"],
  },
  browser: {
    label: "browser",
    color: "orange",
    tools: ["browse_web"],
  },
  ssh: {
    label: "ssh",
    color: "teal",
    tools: ["ssh_connect", "ssh_run", "ssh_read_file", "ssh_write_file", "ssh_tunnel", "ssh_list_connections", "ssh_disconnect"],
  },
  system: {
    label: "system",
    color: "indigo",
    tools: ["get_system_info"],
  },
  updates: {
    label: "updates",
    color: "lime",
    tools: ["check_llama_updates"],
  },
  results: {
    label: "results",
    color: "pink",
    tools: ["search_tool_results"],
  },
};

export function getActiveGroups(tools: string[]): { label: string; color: string; count: number }[] {
  const active: { label: string; color: string; count: number }[] = [];
  for (const group of Object.values(TOOL_GROUPS)) {
    const count = tools.filter((t) => group.tools.includes(t)).length;
    if (count > 0) active.push({ label: group.label, color: group.color, count });
  }
  const knownTools = new Set([...CORE_TOOLS, ...Object.values(TOOL_GROUPS).flatMap((g) => g.tools)]);
  const mcpCount = tools.filter((t) => !knownTools.has(t)).length;
  if (mcpCount > 0) active.push({ label: "mcp", color: "grape", count: mcpCount });
  return active;
}
