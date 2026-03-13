import { useEffect, useMemo, useRef } from "react";
import { Group, Tooltip } from "@mantine/core";
import { useAppStore } from "../../stores/appStore";
import { apiFetch } from "../../services/api";
import { HEALTH_POLL_MS } from "../../config/timing";
import classes from "./StatusBar.module.css";

const CORE_TOOLS = new Set([
  "exec_command", "read_terminal", "read_file", "write_file", "get_working_directory",
]);

const TOOL_GROUPS: Record<string, { label: string; color: string; tools: string[] }> = {
  search: {
    label: "search",
    color: "blue",
    tools: ["search_code", "find_files", "search_code_structural", "list_symbols"],
  },
  memory: {
    label: "memory",
    color: "violet",
    tools: ["save_memory", "search_memory", "search_web_index"],
  },
  web: {
    label: "web",
    color: "cyan",
    tools: ["web_scrape", "web_search", "web_crawl", "discover_tools"],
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
};

function getActiveGroups(tools: string[]): { label: string; color: string; count: number }[] {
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

/** Poll melmbox service health every 30s. */
function useMelmboxStatus() {
  const setMelmboxOnline = useAppStore((s) => s.setMelmboxOnline);
  const authToken = useAppStore((s) => s.authToken);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!authToken) return;

    const check = () => {
      apiFetch("/api/system/services")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) setMelmboxOnline(data.embedding || data.summarizer);
        })
        .catch(() => setMelmboxOnline(false));
    };

    check();
    intervalRef.current = setInterval(check, HEALTH_POLL_MS);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [authToken, setMelmboxOnline]);
}

export function StatusBar() {
  useMelmboxStatus();

  const tokens = useAppStore((s) => s.streamingTokens);
  const contextUsed = useAppStore((s) => s.contextUsed);
  const contextMax = useAppStore((s) => s.contextMax);
  const isStreaming = useAppStore((s) => s.streamingConversations.size > 0);
  const activeTools = useAppStore((s) => s.activeTools);
  const melmboxOnline = useAppStore((s) => s.melmboxOnline);

  const toolGroups = useMemo(() => getActiveGroups(activeTools), [activeTools]);

  return (
    <Group gap="md" className={classes.root}>
      {isStreaming && (
        <span className={classes.tag}>
          <span className={classes.dot} data-color="green" />
          streaming
        </span>
      )}
      {melmboxOnline !== null && (
        <Tooltip
          label={melmboxOnline ? "Smart context: active (embeddings + summarizer)" : "Smart context: offline (basic trimming)"}
          withArrow
        >
          <span className={classes.tag}>
            <span className={classes.dot} data-color={melmboxOnline ? "teal" : "gray"} />
            smart-ctx
          </span>
        </Tooltip>
      )}
      {toolGroups.length > 0 && (
        <Group gap={8}>
          {toolGroups.map((g) => (
            <Tooltip key={g.label} label={`${g.count} tool${g.count > 1 ? "s" : ""}`} withArrow>
              <span className={classes.tag}>
                <span className={classes.dot} data-color={g.color} />
                {g.label}
              </span>
            </Tooltip>
          ))}
        </Group>
      )}
      <span className={classes.sep} />
      <span className={classes.label}>
        {tokens.toLocaleString()} tok
      </span>
      <span className={classes.label}>
        {contextUsed.toLocaleString()}/{contextMax.toLocaleString()} ctx
      </span>
    </Group>
  );
}
