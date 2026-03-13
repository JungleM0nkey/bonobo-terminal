import { useEffect, useMemo, useRef } from "react";
import { Group, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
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

const LLAMA_STATUS_COLOR: Record<string, string> = {
  running: "green",
  starting: "yellow",
  stopping: "yellow",
  stopped: "gray",
  error: "red",
};

const LLAMA_STATUS_LABEL: Record<string, string> = {
  running: "model ready",
  starting: "model starting",
  stopping: "model stopping",
  stopped: "model stopped",
  error: "model error",
};

export function StatusBar() {
  useMelmboxStatus();

  useEffect(() => {
    apiFetch("/api/llama/updates/check")
      .then((res) => res.json())
      .then((data) => {
        if (data.available && data.latest) {
          const currentBuild = data.current?.build ?? "none";
          notifications.show({
            title: "ik_llama.cpp Update Available",
            message: `Build ${data.latest.build} available (current: ${currentBuild})`,
            color: "blue",
            autoClose: 10000,
          });
        }
      })
      .catch(() => {
        // Silently ignore — update checks are not critical
      });
  }, []);

  const tokens = useAppStore((s) => s.streamingTokens);
  const contextUsed = useAppStore((s) => s.contextUsed);
  const contextMax = useAppStore((s) => s.contextMax);
  const isStreaming = useAppStore((s) => s.streamingConversations.size > 0);
  const activeTools = useAppStore((s) => s.activeTools);
  const melmboxOnline = useAppStore((s) => s.melmboxOnline);
  const llamaStatus = useAppStore((s) => s.llamaStatus);
  const llamaError = useAppStore((s) => s.llamaError);
  const presetLabel = useAppStore((s) => s.presetLabel);
  const presetIsRemote = useAppStore((s) => s.presetIsRemote);

  const toolGroups = useMemo(() => getActiveGroups(activeTools), [activeTools]);

  const statusColor = presetIsRemote ? "cyan" : (LLAMA_STATUS_COLOR[llamaStatus] ?? "gray");
  const statusLabel = presetIsRemote ? "remote" : (LLAMA_STATUS_LABEL[llamaStatus] ?? llamaStatus);
  const statusTooltip = presetIsRemote
    ? `Remote API: ${presetLabel}`
    : llamaError
      ? `${statusLabel}: ${llamaError}`
      : `${statusLabel}${presetLabel ? ` (${presetLabel})` : ""}`;

  return (
    <Group gap="md" className={classes.root}>
      <Tooltip label={statusTooltip} withArrow>
        <span className={classes.tag}>
          <span className={classes.dot} data-color={statusColor} />
          {presetIsRemote ? presetLabel || "remote" : presetLabel || statusLabel}
        </span>
      </Tooltip>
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
