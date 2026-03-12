import { useState, useEffect, useCallback, useRef } from "react";
import {
  Stack,
  Group,
  Text,
  Badge,
  Button,
  Tooltip,
  UnstyledButton,
  Code,
  Collapse,
  SegmentedControl,
} from "@mantine/core";
import {
  IconPlayerPlay,
  IconPlayerStop,
  IconRefresh,
  IconCopy,
  IconChevronDown,
  IconChevronRight,
  IconArrowsExchange,
  IconCloud,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { useAppStore } from "../../stores/appStore";

type LlamaStatus = "stopped" | "starting" | "running" | "stopping" | "error";

interface LlamaConfig {
  binary: string;
  model: string;
  port: number;
  extraArgs: string[];
  activePresetId: string | null;
  authToken?: string | null;
}

interface ModelPreset {
  id: string;
  label: string;
  description: string;
  modelPath: string;
  remote?: boolean;
}

interface SyntheticStatus {
  connected: boolean;
  error?: string;
  modelCount?: number;
  quota?: { limit: number; requests: number; renewsAt: string } | null;
}

const STATUS_COLORS: Record<LlamaStatus, string> = {
  running: "green",
  starting: "yellow",
  stopping: "yellow",
  stopped: "gray",
  error: "red",
};

function basename(path: string): string {
  return path.split("/").pop() ?? path;
}

function formatQuotaRenewal(renewsAt: string): string {
  const diff = new Date(renewsAt).getTime() - Date.now();
  if (diff <= 0) return "now";
  const hours = Math.floor(diff / 3_600_000);
  const mins = Math.floor((diff % 3_600_000) / 60_000);
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function LlamaManager() {
  const [status, setStatus] = useState<LlamaStatus>("stopped");
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<LlamaConfig | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [presets, setPresets] = useState<ModelPreset[]>([]);
  const [syntheticStatus, setSyntheticStatus] = useState<SyntheticStatus | null>(null);
  const prevStatusRef = useRef<LlamaStatus>("stopped");
  const autoFilledRef = useRef(false);

  const setAuthToken = useAppStore((s) => s.setAuthToken);
  const authToken = useAppStore((s) => s.authToken);

  const localPresets = presets.filter((p) => !p.remote);
  const remotePresets = presets.filter((p) => p.remote);
  const activePreset = presets.find((p) => p.id === config?.activePresetId);
  const isRemoteActive = activePreset?.remote === true;

  // Fetch config, presets, and synthetic status on mount
  useEffect(() => {
    apiFetch("/api/llama/config")
      .then((r) => r.json())
      .then((data) => setConfig(data))
      .catch(() => {});
    apiFetch("/api/llama/presets")
      .then((r) => r.json())
      .then((data) => setPresets(data))
      .catch(() => {});
    apiFetch("/api/synthetic/status")
      .then((r) => r.json())
      .then((data) => setSyntheticStatus(data))
      .catch(() => setSyntheticStatus({ connected: false, error: "Unreachable" }));
  }, []);

  // SSE stream for real-time status — reconnects when authToken changes
  useEffect(() => {
    if (!authToken) return; // Don't attempt SSE without auth

    const controller = new AbortController();

    (async () => {
      try {
        const res = await apiFetch("/api/llama/status/stream", {
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (line.startsWith("data:")) {
              try {
                const payload = JSON.parse(line.slice(5).trim());
                const newStatus = payload.status as LlamaStatus;
                setStatus(newStatus);
                setError(payload.error ?? null);

                // Dispatch event when transitioning to running
                if (newStatus === "running" && prevStatusRef.current !== "running") {
                  window.dispatchEvent(new CustomEvent("ta:llama-online"));
                }
                prevStatusRef.current = newStatus;
              } catch {
                // ignore parse errors
              }
            }
          }
        }
      } catch {
        // Aborted or connection failed — ignore
      }
    })();

    return () => controller.abort();
  }, [authToken]);

  const handleAction = useCallback(async (action: "start" | "stop" | "restart") => {
    setActionLoading(action);
    try {
      await apiFetch(`/api/llama/${action}`, { method: "POST" });
    } catch {
      // Status will update via SSE
    } finally {
      setActionLoading(null);
    }
  }, []);

  const handleCopyToken = useCallback(() => {
    if (!config?.authToken) return;
    // Auto-fill the auth token field
    setAuthToken(config.authToken);
    // Also copy to clipboard
    navigator.clipboard.writeText(config.authToken).catch(() => {});
    setTokenCopied(true);
    setTimeout(() => setTokenCopied(false), 2000);
  }, [config, setAuthToken]);

  const handleSwap = useCallback(async (presetId: string) => {
    if (!presetId || presetId === config?.activePresetId) return;
    setActionLoading("swap");
    try {
      await apiFetch("/api/llama/swap", {
        method: "POST",
        body: JSON.stringify({ presetId }),
      });
      // Re-fetch config to get updated model/args
      const res = await apiFetch("/api/llama/config");
      const data = await res.json();
      setConfig(data);
      // Notify other components (ModelSelector) about the preset change
      window.dispatchEvent(new CustomEvent("ta:preset-changed"));
    } catch {
      // Status will update via SSE
    } finally {
      setActionLoading(null);
    }
  }, [config?.activePresetId]);

  // Auto-fill auth token on first load if empty (once only)
  useEffect(() => {
    if (!autoFilledRef.current && config?.authToken && !authToken) {
      setAuthToken(config.authToken);
      autoFilledRef.current = true;
    }
  }, [config, authToken, setAuthToken]);

  const isRunning = status === "running" || status === "starting";
  const isStopped = status === "stopped" || status === "error";

  return (
    <Stack gap="xs">
      {/* ── Local Models ── */}
      <Group justify="space-between" wrap="nowrap">
        <Group gap="xs" wrap="nowrap">
          <Text fw={600} size="sm">
            ik_llama.cpp
          </Text>
          {config && (
            <Text size="xs" c="dimmed">
              127.0.0.1:{config.port}
            </Text>
          )}
        </Group>
        <Badge size="sm" color={STATUS_COLORS[status]} variant="dot" py={4}>
          {status}
        </Badge>
      </Group>

      {error && (
        <Text size="xs" c="red">
          {error}
        </Text>
      )}

      {localPresets.length > 0 && (
        <SegmentedControl
          size="xs"
          value={!isRemoteActive ? (config?.activePresetId ?? "") : ""}
          onChange={handleSwap}
          disabled={isRemoteActive || actionLoading !== null}
          data={localPresets.map((p) => ({
            value: p.id,
            label: p.label.replace("Qwen3.5-9B ", ""),
          }))}
        />
      )}

      {/* Process controls — only relevant when a local preset is active */}
      {!isRemoteActive && (
        <Group gap="xs">
          <Button
            size="xs"
            variant="light"
            color="green"
            leftSection={<IconPlayerPlay size={14} />}
            onClick={() => handleAction("start")}
            loading={actionLoading === "start"}
            disabled={isRunning || actionLoading !== null}
          >
            Start
          </Button>
          <Button
            size="xs"
            variant="light"
            color="red"
            leftSection={<IconPlayerStop size={14} />}
            onClick={() => handleAction("stop")}
            loading={actionLoading === "stop"}
            disabled={isStopped || actionLoading !== null}
          >
            Stop
          </Button>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconRefresh size={14} />}
            onClick={() => handleAction("restart")}
            loading={actionLoading === "restart"}
            disabled={isStopped || actionLoading !== null}
          >
            Restart
          </Button>
        </Group>
      )}

      {config?.authToken && !authToken && (
        <Tooltip label={tokenCopied ? "Copied & applied!" : "Copy token and fill auth field"}>
          <Button
            size="xs"
            variant="subtle"
            leftSection={<IconCopy size={14} />}
            onClick={handleCopyToken}
            color={tokenCopied ? "green" : undefined}
          >
            {tokenCopied ? "Applied!" : "Auto-fill auth token"}
          </Button>
        </Tooltip>
      )}

      {actionLoading === "swap" && (
        <Group gap="xs">
          <IconArrowsExchange size={14} />
          <Text size="xs" c="dimmed">
            Swapping model...
          </Text>
        </Group>
      )}

      {/* ── Remote Models (Synthetic) ── */}
      {remotePresets.length > 0 && (
        <>
          <Group justify="space-between" wrap="nowrap" mt="sm">
            <Group gap="xs" wrap="nowrap">
              <IconCloud size={16} />
              <Text fw={600} size="sm">
                Synthetic API
              </Text>
            </Group>
            <Badge
              size="sm"
              color={syntheticStatus?.connected ? "green" : "gray"}
              variant="dot"
              py={4}
            >
              {syntheticStatus?.connected ? "connected" : "offline"}
            </Badge>
          </Group>

          {syntheticStatus?.quota && (
            <Text size="xs" c="dimmed">
              {syntheticStatus.quota.requests}/{syntheticStatus.quota.limit} requests used
              {" — renews in "}
              {formatQuotaRenewal(syntheticStatus.quota.renewsAt)}
            </Text>
          )}

          {syntheticStatus && !syntheticStatus.connected && syntheticStatus.error && (
            <Text size="xs" c="red">
              {syntheticStatus.error}
            </Text>
          )}

          <SegmentedControl
            size="xs"
            value={isRemoteActive ? (config?.activePresetId ?? "") : ""}
            onChange={handleSwap}
            disabled={actionLoading !== null || !syntheticStatus?.connected}
            data={remotePresets.map((p) => ({
              value: p.id,
              label: p.label
                .replace(" (Synthetic)", "")
                .replace("Qwen3.5-", "Q3.5-")
                .replace("Qwen3-Coder ", "Coder ")
                .replace("DeepSeek-", "DS-")
                .replace("GLM-4.7 ", "GLM ")
                .replace("Kimi-", "K-"),
            }))}
          />
        </>
      )}

      {/* ── Startup Config Details ── */}
      {config && !isRemoteActive && (
        <>
          <UnstyledButton onClick={() => setDetailsOpen((o) => !o)}>
            <Group gap={4}>
              {detailsOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
              <Text size="xs" c="dimmed">
                Startup config
              </Text>
            </Group>
          </UnstyledButton>
          <Collapse in={detailsOpen}>
            <Stack gap={4} ml="md">
              <Group gap="xs" wrap="nowrap">
                <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                  Binary
                </Text>
                <Tooltip label={config.binary}>
                  <Code style={{ fontSize: 11 }}>{basename(config.binary)}</Code>
                </Tooltip>
              </Group>
              <Group gap="xs" wrap="nowrap">
                <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                  Model
                </Text>
                <Tooltip label={config.model}>
                  <Code style={{ fontSize: 11 }}>{basename(config.model)}</Code>
                </Tooltip>
              </Group>
              {config.extraArgs.length > 0 && (
                <Group gap="xs" wrap="nowrap">
                  <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                    Flags
                  </Text>
                  <Code style={{ fontSize: 11 }}>{config.extraArgs.join(" ")}</Code>
                </Group>
              )}
            </Stack>
          </Collapse>
        </>
      )}
    </Stack>
  );
}
