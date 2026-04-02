import { ActionIcon, Text, Tooltip } from "@mantine/core";
import { IconChevronDown, IconPlayerPlay, IconPlayerStop, IconRefresh, IconSettings } from "@tabler/icons-react";
import classes from "./ChatInput.module.css";

interface ModelStatusBannerProps {
  llamaStatus: string;
  llamaError: string | null;
  presetIsRemote: boolean;
  presetLabel: string;
  bannerFlash: boolean;
  pickerOpen: boolean;
  actionLoading: string | null;
  onTogglePicker: () => void;
  onToggleSettings: () => void;
  onAction: (action: "start" | "stop" | "restart") => void;
}

export function ModelStatusBanner({
  llamaStatus,
  llamaError,
  presetIsRemote,
  presetLabel,
  bannerFlash,
  pickerOpen,
  actionLoading,
  onTogglePicker,
  onToggleSettings,
  onAction,
}: ModelStatusBannerProps) {
  const isStopped = llamaStatus === "stopped" || llamaStatus === "error";
  const isRunning = llamaStatus === "running";
  const isStopping = llamaStatus === "stopping" || actionLoading === "stop";
  const isStarting = llamaStatus === "starting";
  const actionsDisabled = isStopping || !!actionLoading;

  let statusText: string;
  if (presetIsRemote) statusText = presetLabel || "Remote model";
  else if (isStarting) statusText = presetLabel ? `${presetLabel} — starting` : "Starting model";
  else if (isStopping) statusText = presetLabel ? `${presetLabel} — stopping` : "Stopping model";
  else if (isRunning) statusText = presetLabel || "Model ready";
  else if (llamaStatus === "error") statusText = `Model error${llamaError ? `: ${llamaError.length > 60 ? llamaError.slice(0, 60) + "..." : llamaError}` : ""}`;
  else statusText = presetLabel ? `${presetLabel} — stopped` : "No model loaded";

  return (
    <div className={`${classes.modelBanner} ${bannerFlash ? classes.modelBannerFlash : ""}`}>
      <button
        type="button"
        className={classes.modelBannerLabel}
        onClick={onTogglePicker}
      >
        <Text size="xs" c="dimmed" span>{statusText}</Text>
        {(isStarting || isStopping) && <span className={classes.loadingDots} />}
        <IconChevronDown size={10} className={classes.modelBannerChevron} data-open={pickerOpen || undefined} />
      </button>

      {/* Action buttons */}
      <span className={classes.modelBannerActions}>
        <Tooltip label="Model settings" withArrow>
          <ActionIcon size={18} variant="subtle" color="gray" onClick={onToggleSettings}>
            <IconSettings size={11} />
          </ActionIcon>
        </Tooltip>
        {isStopped && !presetIsRemote && (
          <Tooltip label="Start model" withArrow>
            <ActionIcon size={18} variant="subtle" color="green" onClick={() => onAction("start")} loading={actionLoading === "start"} disabled={!!actionLoading}>
              <IconPlayerPlay size={11} />
            </ActionIcon>
          </Tooltip>
        )}
        {(isRunning || isStopping) && !presetIsRemote && (
          <>
            <Tooltip label="Restart model" withArrow>
              <ActionIcon size={18} variant="subtle" color="gray" onClick={() => onAction("restart")} loading={actionLoading === "restart"} disabled={actionsDisabled}>
                <IconRefresh size={11} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={isStopping ? "Stopping..." : "Stop model"} withArrow>
              <ActionIcon size={18} variant="subtle" color="red" onClick={() => onAction("stop")} loading={isStopping} disabled={actionsDisabled}>
                <IconPlayerStop size={11} />
              </ActionIcon>
            </Tooltip>
          </>
        )}
      </span>
    </div>
  );
}
