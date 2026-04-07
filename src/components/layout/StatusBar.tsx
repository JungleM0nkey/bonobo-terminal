import { useEffect, useMemo } from "react";
import { Group, Tooltip } from "@mantine/core";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { fetchJson } from "../../services/api.js";
import { useVram } from "../../hooks/useVram";
import { useMelmboxStatus } from "../../hooks/useMelmboxStatus";
import { getActiveGroups } from "../../utils/toolGroups";
import classes from "./StatusBar.module.css";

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
  const vram = useVram();

  useEffect(() => {
    fetchJson<{ available: boolean; latest?: { build: number }; current?: { build: number } }>("/api/llama/updates/check")
      .then(async (data) => {
        if (data?.available && data.latest) {
          let currentBuild: string | number = data.current?.build ?? "unknown";
          if (!data.current) {
            // No managed build — try to get source build tag (e.g. "b4568-12-g93ae47e")
            try {
              const info = await fetchJson<{ sourceBuild?: { tag: string } }>("/api/llama/updates/info");
              if (info?.sourceBuild?.tag) currentBuild = info.sourceBuild.tag;
            } catch { /* non-fatal */ }
          }
          window.dispatchEvent(new CustomEvent("ta:update-available", {
            detail: { latestBuild: data.latest.build, currentBuild },
          }));
        }
      })
      .catch(() => {});
  }, []);

  const tokens = useUIStore((s) => s.streamingTokens);
  const contextUsed = useUIStore((s) => s.contextUsed);
  const contextMax = useUIStore((s) => s.contextMax);
  const isStreaming = useUIStore((s) => s.streamingConversations.size > 0);
  const activeTools = useUIStore((s) => s.activeTools);
  const melmboxOnline = useUIStore((s) => s.melmboxOnline);
  const llamaStatus = useUIStore((s) => s.llamaStatus);
  const llamaError = useUIStore((s) => s.llamaError);
  const presetLabel = useSettingsStore((s) => s.presetLabel);
  const presetIsRemote = useUIStore((s) => s.presetIsRemote);

  const toolGroups = useMemo(() => getActiveGroups(activeTools), [activeTools]);

  const presetProvider = useUIStore((s) => s.presetProvider);

  const statusColor = presetIsRemote ? "cyan" : (LLAMA_STATUS_COLOR[llamaStatus] ?? "gray");
  const statusLabel = presetIsRemote ? "remote" : (LLAMA_STATUS_LABEL[llamaStatus] ?? llamaStatus);
  const displayLabel = presetIsRemote
    ? `remote: ${presetProvider ?? "api"}`
    : llamaStatus === "running"
      ? "local: ik_llama.cpp"
      : statusLabel;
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
          {displayLabel}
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
      {contextMax > 0 && (
        <span className={classes.label}>
          {contextUsed.toLocaleString()}/{contextMax.toLocaleString()} ctx
        </span>
      )}
      {vram && (
        <Tooltip
          label={`GPU VRAM: ${((vram.usedMB / 1024)).toFixed(1)} / ${((vram.totalMB / 1024)).toFixed(1)} GB (${Math.round((vram.usedMB / vram.totalMB) * 100)}%)`}
          withArrow
        >
          <span className={classes.tag}>
            <span className={classes.vramBar}>
              <span
                className={classes.vramFill}
                data-level={vram.usedMB / vram.totalMB > 0.9 ? "critical" : vram.usedMB / vram.totalMB > 0.7 ? "warn" : "ok"}
                style={{ width: `${Math.round((vram.usedMB / vram.totalMB) * 100)}%` }}
              />
            </span>
            {(vram.usedMB / 1024).toFixed(1)}/{(vram.totalMB / 1024).toFixed(0)}G
          </span>
        </Tooltip>
      )}
    </Group>
  );
}
