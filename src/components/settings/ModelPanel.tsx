import { useState, useEffect, useCallback, useRef } from "react";
import { Button, Tooltip, Loader } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { FEEDBACK_RESET_MS } from "../../config/timing";
import {
  IconServer,
  IconCloud,
  IconPlayerPlay,
  IconPlayerStop,
  IconRefresh,
  IconCopy,
  IconLoader2,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { useAppStore } from "../../stores/appStore";
import { useLlamaStatus } from "../../hooks/useLlamaStatus";
import type { ModelPreset, LlamaConfig, SyntheticStatusData } from "./modelPanelTypes";
import { basename, formatQuotaRenewal } from "./modelPanelTypes";
import { PresetGrid } from "./PresetGrid";
import { CollapsibleSection } from "./shared";
import classes from "./ModelPanel.module.css";

/* ── ModelPanel ─────────────────────────────────────────────────── */

export function ModelPanel() {
  // Preset state
  const [presets, setPresets] = useState<ModelPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [swapping, setSwapping] = useState(false);

  // Inference config
  const [config, setConfig] = useState<LlamaConfig | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const autoFilledRef = useRef(false);

  // Synthetic state
  const [syntheticStatus, setSyntheticStatus] = useState<SyntheticStatusData | null>(null);

  // Store
  const authToken = useAppStore((s) => s.authToken);
  const [debouncedToken] = useDebouncedValue(authToken, 500);
  const setModel = useAppStore((s) => s.setModel);
  const setAuthToken = useAppStore((s) => s.setAuthToken);

  // SSE status stream
  const { llamaStatus, llamaError } = useLlamaStatus(authToken);

  const localPresets = presets.filter((p) => !p.remote);
  const remotePresets = presets.filter((p) => p.remote);
  const activePreset = presets.find((p) => p.id === activePresetId);
  const isRemoteActive = activePreset?.remote === true;

  /* ── Data fetching ─────────────────────────────────────────── */

  const fetchState = useCallback(async () => {
    try {
      const [configRes, presetsRes] = await Promise.all([
        apiFetch("/api/llama/config"),
        apiFetch("/api/llama/presets"),
      ]);
      if (configRes.ok) {
        const data: LlamaConfig = await configRes.json();
        setConfig(data);
        setActivePresetId(data.activePresetId);
      }
      if (presetsRes.ok) {
        setPresets(await presetsRes.json());
      }
    } catch (e) {
      console.debug("[ModelPanel] server not available:", e);
    }
  }, []);

  useEffect(() => {
    fetchState();
  }, [fetchState, debouncedToken]);

  // Synthetic status
  useEffect(() => {
    apiFetch("/api/synthetic/status")
      .then((r) => {
        if (r.ok) return r.json();
        throw new Error();
      })
      .then((data) => setSyntheticStatus(data))
      .catch(() => setSyntheticStatus({ connected: false, error: "Unreachable" }));
  }, [debouncedToken]);

  // Sync model identity to appStore
  useEffect(() => {
    if (!activePreset) return;
    if (activePreset.remote && activePreset.remoteModelId) {
      setModel(activePreset.remoteModelId, activePreset.label);
    } else {
      setModel(activePreset.id, activePreset.label);
    }
  }, [activePreset, setModel]);

  /* ── Actions ───────────────────────────────────────────────── */

  const handleSwap = useCallback(
    async (presetId: string) => {
      if (!presetId || presetId === activePresetId) return;
      setSwapping(true);
      try {
        await apiFetch("/api/llama/swap", {
          method: "POST",
          body: JSON.stringify({ presetId }),
        });
        const res = await apiFetch("/api/llama/config");
        if (res.ok) {
          const data: LlamaConfig = await res.json();
          setConfig(data);
          setActivePresetId(data.activePresetId);
        }
      } catch (e) {
        console.debug("[ModelPanel] swap error (SSE will update):", e);
      } finally {
        window.dispatchEvent(new CustomEvent("ta:preset-changed"));
        setSwapping(false);
      }
    },
    [activePresetId],
  );

  const handleAction = useCallback(async (action: "start" | "stop" | "restart") => {
    setActionLoading(action);
    try {
      await apiFetch(`/api/llama/${action}`, { method: "POST" });
    } catch (e) {
      console.debug("[ModelPanel] action error (SSE will update):", e);
    } finally {
      setActionLoading(null);
    }
  }, []);

  const handleCopyToken = useCallback(() => {
    if (!config?.authToken) return;
    setAuthToken(config.authToken);
    navigator.clipboard.writeText(config.authToken).catch(() => {});
    setTokenCopied(true);
    setTimeout(() => setTokenCopied(false), FEEDBACK_RESET_MS);
  }, [config, setAuthToken]);

  // Auto-fill auth token on first load
  useEffect(() => {
    if (!autoFilledRef.current && config?.authToken && !authToken) {
      setAuthToken(config.authToken);
      autoFilledRef.current = true;
    }
  }, [config, authToken, setAuthToken]);

  const isRunning = llamaStatus === "running" || llamaStatus === "starting";
  const isStopped = llamaStatus === "stopped" || llamaStatus === "error";

  /* ── Render ────────────────────────────────────────────────── */

  if (presets.length === 0) {
    return (
      <div className={classes.root}>
        <Loader size="xs" />
      </div>
    );
  }

  return (
    <div className={classes.root}>
      {/* ── Local section ── */}
      {localPresets.length > 0 && (
        <div className={classes.section}>
          <div className={classes.sectionRow}>
            <div className={classes.sectionLabel}>
              <IconServer size={13} />
              Local
            </div>
            {!isRemoteActive ? (
              <div className={classes.sectionMeta}>
                {config && <span className={classes.statusText}>:{config.port}</span>}
                <div
                  className={classes.statusPulse}
                  data-status={llamaStatus}
                  title={llamaStatus}
                />
                <span className={classes.statusText}>{llamaStatus}</span>
              </div>
            ) : (
              <span className={classes.statusTextMuted}>
                {llamaStatus === "running" ? "ready" : llamaStatus}
              </span>
            )}
          </div>

            <PresetGrid
              presets={localPresets}
              activePresetId={activePresetId}
              disabled={swapping}
              onSelect={handleSwap}
            />

          {/* Process controls */}
          <div className={classes.controls}>
            <Button
              className={classes.controlBtn}
              size="compact-xs"
              variant="light"
              color="green"
              leftSection={<IconPlayerPlay size={12} />}
              onClick={() => handleAction("start")}
              loading={actionLoading === "start"}
              disabled={isRunning || actionLoading !== null}
            >
              Start
            </Button>
            <Button
              className={classes.controlBtn}
              size="compact-xs"
              variant="light"
              color="red"
              leftSection={<IconPlayerStop size={12} />}
              onClick={() => handleAction("stop")}
              loading={actionLoading === "stop"}
              disabled={isStopped || actionLoading !== null}
            >
              Stop
            </Button>
            <Button
              className={classes.controlBtn}
              size="compact-xs"
              variant="light"
              leftSection={<IconRefresh size={12} />}
              onClick={() => handleAction("restart")}
              loading={actionLoading === "restart"}
              disabled={isStopped || actionLoading !== null}
            >
              Restart
            </Button>
          </div>

          {llamaError && (
            <div className={classes.errorText}>{llamaError}</div>
          )}

          {config?.authToken && !authToken && (
            <div className={classes.controls}>
              <Tooltip label={tokenCopied ? "Copied & applied!" : "Copy token and fill auth field"}>
                <Button
                  className={classes.controlBtn}
                  size="compact-xs"
                  variant="subtle"
                  leftSection={<IconCopy size={12} />}
                  onClick={handleCopyToken}
                  color={tokenCopied ? "green" : undefined}
                  fullWidth
                >
                  {tokenCopied ? "Applied!" : "Auto-fill auth token"}
                </Button>
              </Tooltip>
            </div>
          )}

          {config && (
            <div>
              <CollapsibleSection title="Startup config">
                <div className={classes.configDetails}>
                  <div className={classes.configRow}>
                    <span className={classes.configKey}>bin</span>
                    <Tooltip label={config.binary}>
                      <span className={classes.configVal}>{basename(config.binary)}</span>
                    </Tooltip>
                  </div>
                  <div className={classes.configRow}>
                    <span className={classes.configKey}>model</span>
                    <Tooltip label={config.model}>
                      <span className={classes.configVal}>{basename(config.model)}</span>
                    </Tooltip>
                  </div>
                  {config.extraArgs.length > 0 && (
                    <div className={classes.configRow}>
                      <span className={classes.configKey}>flags</span>
                      <span className={classes.configVal}>{config.extraArgs.join(" ")}</span>
                    </div>
                  )}
                </div>
              </CollapsibleSection>
            </div>
          )}

          {swapping && !isRemoteActive && (
            <div className={classes.swapIndicator}>
              <IconLoader2 size={12} className={classes.spinIcon} />
              Swapping model...
            </div>
          )}
        </div>
      )}

      {/* ── Divider ── */}
      {localPresets.length > 0 && remotePresets.length > 0 && (
        <div className={classes.divider} />
      )}

      {/* ── Remote section ── */}
      {remotePresets.length > 0 && (
        <div className={classes.section}>
          <div className={classes.sectionRow}>
            <div className={classes.sectionLabel}>
              <IconCloud size={13} />
              Remote
            </div>
            {isRemoteActive ? (
              <div className={classes.sectionMeta}>
                <div
                  className={classes.statusPulse}
                  data-status={syntheticStatus?.connected ? "connected" : "offline"}
                  title={syntheticStatus?.connected ? "connected" : "offline"}
                />
                <span className={classes.statusText}>
                  {syntheticStatus?.connected ? "connected" : "offline"}
                </span>
              </div>
            ) : (
              <span className={classes.statusTextMuted}>
                {syntheticStatus?.connected ? "available" : "offline"}
              </span>
            )}
          </div>

            <PresetGrid
              presets={remotePresets}
              activePresetId={activePresetId}
              disabled={swapping}
              isPresetDisabled={(_, isActive) =>
                !syntheticStatus?.connected && !isActive
              }
              onSelect={handleSwap}
            />

          {/* Quota bar */}
          {syntheticStatus?.quota && (
            <div className={classes.quotaRow}>
              <div className={classes.quotaBar}>
                <div
                  className={classes.quotaFill}
                  style={{ width: `${Math.min(100, (syntheticStatus.quota.requests / syntheticStatus.quota.limit) * 100)}%` }}
                  data-warn={syntheticStatus.quota.requests / syntheticStatus.quota.limit > 0.7 || undefined}
                  data-critical={syntheticStatus.quota.requests / syntheticStatus.quota.limit > 0.9 || undefined}
                />
              </div>
              <span className={classes.quotaText}>
                {syntheticStatus.quota.requests}/{syntheticStatus.quota.limit}
                {" \u00b7 "}
                {formatQuotaRenewal(syntheticStatus.quota.renewsAt)}
              </span>
            </div>
          )}

          {syntheticStatus && !syntheticStatus.connected && syntheticStatus.error && (
            <div className={classes.errorText}>{syntheticStatus.error}</div>
          )}

          {swapping && isRemoteActive && (
            <div className={classes.swapIndicator}>
              <IconLoader2 size={12} className={classes.spinIcon} />
              Swapping model...
            </div>
          )}
        </div>
      )}
    </div>
  );
}
