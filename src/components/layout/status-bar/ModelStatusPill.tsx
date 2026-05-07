import { useEffect } from "react";
import { IconCloud } from "@tabler/icons-react";
import { useUIStore } from "../../../stores/uiStore.js";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useRemoteModelsStore } from "../../../stores/remoteModelsStore.js";
import { ModelAvatar } from "../../shared/ModelAvatar.js";
import { ProviderAvatar } from "../../../views/models/components/ProviderAvatar.js";
import { StatusPill } from "./StatusPill";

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

export function ModelStatusPill() {
  const llamaStatus = useUIStore((s) => s.llamaStatus);
  const llamaError = useUIStore((s) => s.llamaError);
  const presetIsRemote = useUIStore((s) => s.presetIsRemote);
  const presetAvatarAuthor = useUIStore((s) => s.presetAvatarAuthor);
  const presetProvider = useUIStore((s) => s.presetProvider);
  const presetLabel = useSettingsStore((s) => s.presetLabel);
  const providers = useRemoteModelsStore((s) => s.providers);
  const loadProviders = useRemoteModelsStore((s) => s.loadProviders);

  // Lazy-load the providers list the first time we render a remote pill so
  // ProviderAvatar can resolve a brand favicon without waiting for the user
  // to open the Remote Models tab.
  useEffect(() => {
    if (presetIsRemote && providers.length === 0) {
      void loadProviders();
    }
  }, [presetIsRemote, providers.length, loadProviders]);

  const provider =
    presetIsRemote && presetProvider
      ? providers.find((p) => p.displayName.toLowerCase() === presetProvider.toLowerCase())
      : null;

  const statusColor = presetIsRemote ? "cyan" : (LLAMA_STATUS_COLOR[llamaStatus] ?? "gray");
  const statusLabel = presetIsRemote ? "remote" : (LLAMA_STATUS_LABEL[llamaStatus] ?? llamaStatus);
  const displayLabel = presetIsRemote
    ? (presetProvider ?? "api")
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

  if (!displayLabel) return null;
  return (
    <StatusPill color={statusColor} tooltip={statusTooltip}>
      {presetIsRemote ? (
        provider ? (
          <ProviderAvatar provider={provider} size={14} />
        ) : (
          <IconCloud size={14} />
        )
      ) : (
        <ModelAvatar avatarAuthor={presetAvatarAuthor} presetLabel={presetLabel} size={14} />
      )}
      {displayLabel}
    </StatusPill>
  );
}
