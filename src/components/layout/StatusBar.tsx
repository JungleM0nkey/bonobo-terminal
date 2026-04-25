import { useCallback, useEffect, useMemo, useState } from "react";
import { ActionIcon, Group, Tooltip } from "@bonobo/ui";
import {
  IconBook2,
  IconDatabase,
  IconDownload,
  IconPlayerStop,
  IconScreenShare,
  IconSettings,
  IconShield,
  IconShieldLock,
} from "@tabler/icons-react";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { fetchJson } from "../../services/api.js";
import { useVram } from "../../hooks/useVram";
import { useMelmboxStatus } from "../../hooks/useMelmboxStatus";
import { useVpnGateway } from "../../hooks/useVpnGateway";
import { startRecording, stopRecording } from "../../services/recordingService";
import { getActiveGroups } from "../../utils/toolGroups";
import { ModelAvatar } from "../shared/ModelAvatar.js";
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
  const presetAvatarAuthor = useUIStore((s) => s.presetAvatarAuthor);

  const toolGroups = useMemo(() => getActiveGroups(activeTools), [activeTools]);

  const presetProvider = useUIStore((s) => s.presetProvider);

  const recording = useUIStore((s) => s.recording);
  const toggleSettings = useUIStore((s) => s.toggleSettings);
  const { proxyActive } = useVpnGateway();

  const [recordingElapsed, setRecordingElapsed] = useState(0);

  useEffect(() => {
    if (!recording) {
      setRecordingElapsed(0);
      return;
    }
    const start = Date.now();
    const tick = () => setRecordingElapsed(Math.floor((Date.now() - start) / 1000));
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [recording]);

  const formatDuration = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  const handleToggleRecording = useCallback(async () => {
    if (recording) {
      try {
        await stopRecording();
      } catch {
        useUIStore.getState().setRecording(false);
      }
      return;
    }
    try {
      await startRecording();
      useUIStore.getState().setRecording(true);
    } catch (err) {
      useUIStore.getState().setRecording(false);
    }
  }, [recording]);

  const openVpnSettings = useCallback(() => {
    useUIStore.setState({ settingsRequestedTab: "general" });
    if (!useUIStore.getState().settingsOpen) toggleSettings();
  }, [toggleSettings]);

  const openUpdater = useCallback(() => {
    window.dispatchEvent(new CustomEvent("ta:open-updater"));
  }, []);

  const statusColor = presetIsRemote ? "cyan" : (LLAMA_STATUS_COLOR[llamaStatus] ?? "gray");
  const statusLabel = presetIsRemote ? "remote" : (LLAMA_STATUS_LABEL[llamaStatus] ?? llamaStatus);
  const displayLabel = presetIsRemote
    ? `remote: ${presetProvider ?? "api"}`
    : llamaStatus === "running"
      ? "local: ik_llama.cpp"
      : llamaStatus === "stopped"
        ? null
        : statusLabel;
  const statusTooltip = presetIsRemote
    ? `Remote API: ${presetLabel}`
    : llamaError
      ? `${statusLabel}: ${llamaError}`
      : `${statusLabel}${presetLabel ? ` (${presetLabel})` : ""}`;

  return (
    <Group gap="md" align="center" className={classes.root}>
      {displayLabel && (
        <Tooltip label={statusTooltip} withArrow>
          <span className={classes.tag}>
            <span className={classes.dot} data-color={statusColor} />
            <ModelAvatar avatarAuthor={presetAvatarAuthor} presetLabel={presetLabel} size={14} />
            {displayLabel}
          </span>
        </Tooltip>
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
      <Group gap={2} wrap="nowrap" className={classes.actionGroup}>
        <Tooltip label="Resources" withArrow>
          <ActionIcon
            variant="subtle"
            size="sm"
            color="gray"
            aria-label="Resources"
            onClick={() => useUIStore.getState().toggleResources()}
            className={classes.iconBtn}
          >
            <IconDatabase size={14} stroke={1.5} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={recording ? "Stop recording" : "Record screen"} withArrow>
          <ActionIcon
            variant="subtle"
            size="sm"
            color={recording ? "red" : "gray"}
            aria-label={recording ? "Stop recording" : "Record screen"}
            onClick={handleToggleRecording}
            className={[classes.iconBtn, recording ? classes.recordingBtn : undefined].filter(Boolean).join(" ")}
          >
            {recording ? <IconPlayerStop size={14} stroke={1.5} /> : <IconScreenShare size={14} stroke={1.5} />}
          </ActionIcon>
        </Tooltip>
        {recording && <span className={classes.label}>{formatDuration(recordingElapsed)}</span>}
        <Tooltip label={proxyActive ? "VPN proxy: ON" : "VPN proxy: OFF"} withArrow>
          <ActionIcon
            variant="subtle"
            size="sm"
            color={proxyActive ? "green" : "gray"}
            aria-label="VPN proxy settings"
            onClick={openVpnSettings}
            className={[classes.iconBtn, proxyActive ? classes.vpnActiveBtn : undefined].filter(Boolean).join(" ")}
          >
            {proxyActive ? <IconShieldLock size={14} stroke={1.5} /> : <IconShield size={14} stroke={1.5} />}
          </ActionIcon>
        </Tooltip>
        <Tooltip label="ik_llama.cpp Updates" withArrow>
          <ActionIcon variant="subtle" size="sm" color="gray" aria-label="Updates" onClick={openUpdater} className={classes.iconBtn}>
            <IconDownload size={14} stroke={1.5} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Settings" withArrow>
          <ActionIcon variant="subtle" size="sm" color="gray" aria-label="Settings" onClick={toggleSettings} className={classes.iconBtn}>
            <IconSettings size={14} stroke={1.5} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Component library" withArrow>
          <ActionIcon
            component="a"
            href="/components"
            target="_blank"
            rel="noopener noreferrer"
            variant="subtle"
            size="sm"
            color="gray"
            aria-label="Open component library"
            className={classes.iconBtn}
          >
            <IconBook2 size={14} />
          </ActionIcon>
        </Tooltip>
      </Group>
    </Group>
  );
}
