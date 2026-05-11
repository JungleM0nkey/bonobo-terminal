import { useCallback, useEffect, useState } from "react";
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
import { useUIStore } from "../../../stores/uiStore.js";
import { useVpnGateway } from "../../../hooks/system/useVpnGateway";
import { startRecording, stopRecording } from "../../../services/recordingService";
import animClasses from "../../../styles/animations.module.css";
import utilClasses from "../../../styles/utilities.module.css";
import classes from "./StatusBar.module.css";

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function StatusBarActions() {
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
    } catch {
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

  return (
    <Group gap={2} wrap="nowrap" className={classes.actionGroup}>
      <Tooltip label="Resources" withArrow>
        <ActionIcon
          variant="subtle"
          size="sm"
          color="gray"
          aria-label="Resources"
          onClick={() => useUIStore.getState().toggleResources()}
          className={utilClasses.fwBtn}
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
          className={[utilClasses.fwBtn, recording ? animClasses.pulse : undefined].filter(Boolean).join(" ")}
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
          className={[utilClasses.fwBtn, proxyActive ? animClasses.pulse : undefined].filter(Boolean).join(" ")}
        >
          {proxyActive ? <IconShieldLock size={14} stroke={1.5} /> : <IconShield size={14} stroke={1.5} />}
        </ActionIcon>
      </Tooltip>
      <Tooltip label="ik_llama.cpp Updates" withArrow>
        <ActionIcon variant="subtle" size="sm" color="gray" aria-label="Updates" onClick={openUpdater} className={utilClasses.fwBtn}>
          <IconDownload size={14} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Settings" withArrow>
        <ActionIcon variant="subtle" size="sm" color="gray" aria-label="Settings" onClick={toggleSettings} className={utilClasses.fwBtn}>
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
          className={utilClasses.fwBtn}
        >
          <IconBook2 size={14} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}
