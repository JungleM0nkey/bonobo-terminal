import { useEffect, useMemo, useRef } from "react";
import { Group, Text, Badge, Tooltip } from "@mantine/core";
import { useAppStore } from "../../stores/appStore";
import { apiFetch } from "../../services/api";
import classes from "./StatusBar.module.css";

const CORE_TOOLS = new Set([
  "exec_command", "read_terminal", "read_file", "write_file", "get_working_directory",
]);

const TOOL_GROUPS: Record<string, { label: string; color: string; tools: string[] }> = {
  search: {
    label: "Code Search",
    color: "blue",
    tools: ["search_code", "find_files", "search_code_structural", "list_symbols"],
  },
  memory: {
    label: "Memory",
    color: "violet",
    tools: ["save_memory", "search_memory", "search_web_index"],
  },
  web: {
    label: "Web",
    color: "cyan",
    tools: ["web_scrape", "web_search", "web_crawl", "discover_tools"],
  },
  browser: {
    label: "Browser",
    color: "orange",
    tools: ["browse_web"],
  },
  ssh: {
    label: "SSH",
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
  // Count any MCP tools (not in core or any group)
  const knownTools = new Set([...CORE_TOOLS, ...Object.values(TOOL_GROUPS).flatMap((g) => g.tools)]);
  const mcpCount = tools.filter((t) => !knownTools.has(t)).length;
  if (mcpCount > 0) active.push({ label: "MCP", color: "grape", count: mcpCount });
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
    intervalRef.current = setInterval(check, 30_000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [authToken, setMelmboxOnline]);
}

export function StatusBar() {
  useMelmboxStatus();

  const tokens = useAppStore((s) => s.streamingTokens);
  const speed = useAppStore((s) => s.streamingSpeed);
  const contextUsed = useAppStore((s) => s.contextUsed);
  const contextMax = useAppStore((s) => s.contextMax);
  const isStreaming = useAppStore((s) => s.streamingConversations.size > 0);
  const model = useAppStore((s) => s.model);
  const activeTools = useAppStore((s) => s.activeTools);
  const melmboxOnline = useAppStore((s) => s.melmboxOnline);

  const toolGroups = useMemo(() => getActiveGroups(activeTools), [activeTools]);

  return (
    <Group gap="lg" className={classes.root}>
      {model && (
        <Text size="xs" c="dimmed">
          Model: {model}
        </Text>
      )}
      {isStreaming && (
        <Badge size="xs" variant="dot" color="green">
          Streaming
        </Badge>
      )}
      {melmboxOnline !== null && (
        <Tooltip
          label={melmboxOnline ? "Smart context: active (embeddings + summarizer)" : "Smart context: offline (basic trimming)"}
          withArrow
        >
          <Badge size="xs" variant="dot" color={melmboxOnline ? "teal" : "gray"}>
            Context
          </Badge>
        </Tooltip>
      )}
      {toolGroups.length > 0 && (
        <Group gap={4}>
          {toolGroups.map((g) => (
            <Tooltip key={g.label} label={`${g.count} tool${g.count > 1 ? "s" : ""}`} withArrow>
              <Badge size="xs" variant="light" color={g.color}>
                {g.label}
              </Badge>
            </Tooltip>
          ))}
        </Group>
      )}
      <Text size="xs" c="dimmed">
        Tokens: {tokens.toLocaleString()}
      </Text>
      <Text size="xs" c="dimmed">
        Speed: {speed.toFixed(1)} t/s
      </Text>
      <Text size="xs" c="dimmed">
        Context: {contextUsed.toLocaleString()}/{contextMax.toLocaleString()}
      </Text>
    </Group>
  );
}
