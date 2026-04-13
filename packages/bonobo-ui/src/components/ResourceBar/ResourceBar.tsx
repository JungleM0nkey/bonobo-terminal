import { Tooltip, Loader } from "@mantine/core";
import {
  IconPower,
  IconRefresh,
  IconGauge,
  IconPlayerPlay,
} from "@tabler/icons-react";
import type { ResourceStats } from "../../types/resources";
import classes from "./ModelPanel.module.css";

export interface ResourceBarProps {
  resources: ResourceStats;
  llamaStatus: string;
  actionLoading: string | null;
  isRunning: boolean;
  onAction: (action: "start" | "stop" | "restart") => void;
  onSpeedTest: () => void;
}

export function ResourceBar({
  resources,
  llamaStatus,
  actionLoading,
  isRunning,
  onAction,
  onSpeedTest,
}: ResourceBarProps) {
  return (
    <div className={classes.resourceBar}>
      {/* Model process usage (orange VRAM, yellow RAM) */}
      {(resources.modelVramMB != null || resources.modelRamMB != null) && (
        <>
          <div className={classes.resourceTrack}>
            {resources.modelVramMB != null && (
              <Tooltip label={`Model VRAM: ${(resources.modelVramMB / 1024).toFixed(1)} / ${(resources.totalMB / 1024).toFixed(0)} GB`}>
                <div className={classes.resourceSegModelVram} style={{ width: `${Math.min(100, (resources.modelVramMB / resources.totalMB) * 100)}%` }} />
              </Tooltip>
            )}
            {resources.modelRamMB != null && resources.ramTotalMB != null && (
              <Tooltip label={`Model RAM: ${(resources.modelRamMB / 1024).toFixed(1)} / ${(resources.ramTotalMB / 1024).toFixed(0)} GB`}>
                <div className={classes.resourceSegModelRam} style={{ width: `${Math.min(100, (resources.modelRamMB / resources.ramTotalMB) * 100)}%` }} />
              </Tooltip>
            )}
          </div>
          <span className={classes.resourceLabels}>
            {resources.modelVramMB != null && (
              <span className={classes.resourceLabelModelVram}>model VRAM {(resources.modelVramMB / 1024).toFixed(1)}G</span>
            )}
            {resources.modelRamMB != null && (
              <span className={classes.resourceLabelModelRam}>model RAM {(resources.modelRamMB / 1024).toFixed(1)}G</span>
            )}
          </span>
        </>
      )}
      {/* System-wide usage (teal VRAM, blue RAM) */}
      <div className={classes.resourceTrack}>
        <Tooltip label={`VRAM: ${(resources.usedMB / 1024).toFixed(1)} / ${(resources.totalMB / 1024).toFixed(0)} GB`}>
          <div className={classes.resourceSegVram} style={{ width: `${Math.min(100, (resources.usedMB / resources.totalMB) * 100)}%` }} />
        </Tooltip>
        {resources.ramUsedMB != null && resources.ramTotalMB != null && (
          <Tooltip label={`RAM: ${(resources.ramUsedMB / 1024).toFixed(1)} / ${(resources.ramTotalMB / 1024).toFixed(0)} GB`}>
            <div className={classes.resourceSegRam} style={{ width: `${Math.min(100, (resources.ramUsedMB / resources.ramTotalMB) * 100)}%` }} />
          </Tooltip>
        )}
      </div>
      <span className={classes.resourceLabels}>
        <span className={classes.resourceLabelVram}>VRAM {(resources.usedMB / 1024).toFixed(1)}/{(resources.totalMB / 1024).toFixed(0)}G</span>
        {resources.ramUsedMB != null && resources.ramTotalMB != null && (
          <span className={classes.resourceLabelRam}>RAM {(resources.ramUsedMB / 1024).toFixed(0)}/{(resources.ramTotalMB / 1024).toFixed(0)}G</span>
        )}
        {isRunning ? (() => {
          const isStopping = llamaStatus === "stopping" || actionLoading === "stop";
          const isStarting = llamaStatus === "starting" || actionLoading === "start";
          const actionsDisabled = isStopping || isStarting || !!actionLoading;
          return (
            <span className={classes.resourceActions} data-disabled={actionsDisabled || undefined}>
              <Tooltip label="Speed test">
                <span
                  className={classes.presetStop}
                  role="button"
                  onClick={actionsDisabled ? undefined : onSpeedTest}
                >
                  <IconGauge size={12} />
                </span>
              </Tooltip>
              <Tooltip label="Restart model">
                <span
                  className={classes.presetStop}
                  data-loading={actionLoading === "restart" || undefined}
                  role="button"
                  onClick={actionsDisabled ? undefined : () => onAction("restart")}
                >
                  {actionLoading === "restart" ? <Loader size={10} color="var(--mantine-color-dimmed)" /> : <IconRefresh size={12} />}
                </span>
              </Tooltip>
              <Tooltip label={isStopping ? "Stopping..." : "Stop model"}>
                <span
                  className={classes.presetStop}
                  data-loading={isStopping || undefined}
                  role="button"
                  onClick={actionsDisabled ? undefined : () => onAction("stop")}
                >
                  {isStopping ? <Loader size={10} color="var(--mantine-color-dimmed)" /> : <IconPower size={12} />}
                </span>
              </Tooltip>
            </span>
          );
        })() : (llamaStatus === "stopped" || llamaStatus === "error") && (
          <span className={classes.resourceActions}>
            <Tooltip label="Start model">
              <span
                className={classes.presetStart}
                role="button"
                onClick={actionLoading ? undefined : () => onAction("start")}
              >
                {actionLoading === "start"
                  ? <Loader size={10} color="var(--mantine-color-dimmed)" />
                  : <><IconPlayerPlay size={12} /> Start</>}
              </span>
            </Tooltip>
          </span>
        )}
      </span>
    </div>
  );
}
