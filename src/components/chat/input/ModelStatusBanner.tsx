import { ActionIcon, Text, Tooltip } from "@bonobo/ui";
import {
  IconChevronDown,
  IconCloud,
  IconCpu,
  IconPlayerPlay,
  IconPlayerStop,
  IconRefresh,
  IconSettings,
} from "@tabler/icons-react";
import { useUIStore } from "../../../stores/uiStore.js";
import { ModelAvatar } from "../../shared/ModelAvatar.js";
import classes from "./ChatInput.module.css";

interface ModelStatusBannerProps {
  llamaStatus: string;
  llamaError: string | null;
  presetIsRemote: boolean;
  presetLabel: string | null;
  presetProvider?: string;
  bannerFlash: boolean;
  pickerOpen: boolean;
  actionLoading: string | null;
  onTogglePicker: () => void;
  onToggleSettings: () => void;
  onAction: (action: "start" | "stop" | "restart") => void;
}

/**
 * Local override of `@bonobo/ui`'s ModelStatusBanner that prepends the active
 * model's avatar to the left of the cloud/cpu scope icon. Mirrors the library
 * layout via `.modelBanner*` classes that already exist in ChatInput.module.css.
 */
export function ModelStatusBanner({
  llamaStatus,
  llamaError,
  presetIsRemote,
  presetLabel,
  presetProvider,
  bannerFlash,
  pickerOpen,
  actionLoading,
  onTogglePicker,
  onToggleSettings,
  onAction,
}: ModelStatusBannerProps) {
  const presetAvatarAuthor = useUIStore((s) => s.presetAvatarAuthor);

  const stopped = llamaStatus === "stopped" || llamaStatus === "error";
  const running = llamaStatus === "running";
  const stopping = llamaStatus === "stopping" || actionLoading === "stop";
  const starting = llamaStatus === "starting";
  const busy = stopping || !!actionLoading;

  const fullName = presetLabel
    ? `${presetIsRemote ? (presetProvider ?? "remote") : "local"}/${presetLabel}`
    : "";

  let label: string;
  if (presetIsRemote) {
    label = fullName || "Remote model";
  } else if (starting) {
    label = fullName ? `${fullName} — starting` : "Starting model";
  } else if (stopping) {
    label = fullName ? `${fullName} — stopping` : "Stopping model";
  } else if (running) {
    label = fullName || "Model ready";
  } else if (llamaStatus === "error") {
    const trimmed = llamaError && llamaError.length > 60 ? `${llamaError.slice(0, 60)}...` : llamaError;
    label = `Model error${trimmed ? `: ${trimmed}` : ""}`;
  } else {
    label = fullName ? `${fullName} — stopped` : "No model loaded";
  }

  const ScopeIcon = presetIsRemote ? IconCloud : IconCpu;

  return (
    <div className={`${classes.modelBanner} ${bannerFlash ? classes.modelBannerFlash : ""}`}>
      <button
        type="button"
        className={classes.modelBannerLabel}
        onClick={onTogglePicker}
      >
        <ModelAvatar avatarAuthor={presetAvatarAuthor} presetLabel={presetLabel ?? undefined} size={14} />
        <ScopeIcon size={11} className={classes.modelBannerScopeIcon} />
        <Text size="xs" c="dimmed" span>
          {label}
        </Text>
        {(starting || stopping) && <span className={classes.loadingDots} />}
        <IconChevronDown size={10} className={classes.modelBannerChevron} data-open={pickerOpen || undefined} />
      </button>
      <span className={classes.modelBannerActions}>
        <Tooltip label="Model settings" withArrow>
          <ActionIcon size={18} variant="subtle" color="gray" onClick={onToggleSettings} aria-label="Model settings">
            <IconSettings size={11} />
          </ActionIcon>
        </Tooltip>
        {stopped && !presetIsRemote && (
          <Tooltip label="Start model" withArrow>
            <ActionIcon
              size={18}
              variant="subtle"
              color="green"
              onClick={() => onAction("start")}
              loading={actionLoading === "start"}
              disabled={!!actionLoading}
              aria-label="Start model"
            >
              <IconPlayerPlay size={11} />
            </ActionIcon>
          </Tooltip>
        )}
        {(running || stopping) && !presetIsRemote && (
          <>
            <Tooltip label="Restart model" withArrow>
              <ActionIcon
                size={18}
                variant="subtle"
                color="gray"
                onClick={() => onAction("restart")}
                loading={actionLoading === "restart"}
                disabled={busy}
                aria-label="Restart model"
              >
                <IconRefresh size={11} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={stopping ? "Stopping..." : "Stop model"} withArrow>
              <ActionIcon
                size={18}
                variant="subtle"
                color="red"
                onClick={() => onAction("stop")}
                loading={stopping}
                disabled={busy}
                aria-label={stopping ? "Stopping..." : "Stop model"}
              >
                <IconPlayerStop size={11} />
              </ActionIcon>
            </Tooltip>
          </>
        )}
      </span>
    </div>
  );
}
