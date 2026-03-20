import { useEffect, useMemo } from "react";
import { ActionIcon, Group, Tooltip } from "@mantine/core";
import { IconPlayerPlay, IconPlayerStop, IconRefresh } from "@tabler/icons-react";
import { notifications } from "@mantine/notifications";
import { useAppStore } from "../../stores/appStore";
import { apiFetch } from "../../services/api";
import { useVram } from "../../hooks/useVram";
import { useMelmboxStatus } from "../../hooks/useMelmboxStatus";
import { useLlamaActions } from "../../hooks/useLlamaActions";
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
  const { handleAction: handleLlamaAction, actionLoading } = useLlamaActions();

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

  const isStopped = llamaStatus === "stopped" || llamaStatus === "error";
  const isRunning = llamaStatus === "running";
  const isTransitioning = llamaStatus === "starting" || llamaStatus === "stopping";

  return (
    <Group gap="md" className={classes.root}>
      <Tooltip label={statusTooltip} withArrow>
        <span className={classes.tag}>
          <span className={classes.dot} data-color={statusColor} />
          {presetIsRemote ? presetLabel || "remote" : presetLabel || statusLabel}
        </span>
      </Tooltip>
      {!presetIsRemote && (
        <Group gap={0} className={classes.modelActions}>
          {isStopped && (
            <Tooltip label="Start model" withArrow>
              <ActionIcon size={16} variant="subtle" color="green" onClick={() => handleLlamaAction("start")} loading={actionLoading === "start"} disabled={isTransitioning || actionLoading !== null}>
                <IconPlayerPlay size={10} />
              </ActionIcon>
            </Tooltip>
          )}
          {isRunning && (
            <>
              <Tooltip label="Restart model" withArrow>
                <ActionIcon size={16} variant="subtle" color="gray" onClick={() => handleLlamaAction("restart")} loading={actionLoading === "restart"} disabled={isTransitioning || actionLoading !== null}>
                  <IconRefresh size={10} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Stop model" withArrow>
                <ActionIcon size={16} variant="subtle" color="red" onClick={() => handleLlamaAction("stop")} loading={actionLoading === "stop"} disabled={isTransitioning || actionLoading !== null}>
                  <IconPlayerStop size={10} />
                </ActionIcon>
              </Tooltip>
            </>
          )}
        </Group>
      )}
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
