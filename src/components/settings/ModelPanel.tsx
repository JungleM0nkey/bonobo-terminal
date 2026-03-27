import { useState, useEffect, useCallback, useRef } from "react";
import { Button, Tooltip, Loader } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { FEEDBACK_RESET_MS } from "../../config/timing";
import {
  IconPlayerPlay,
  IconPlayerStop,
  IconRefresh,
  IconCopy,
  IconLoader2,
  IconChevronRight,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { useAppStore } from "../../stores/appStore";
import { useLlamaActions } from "../../hooks/useLlamaActions";
import type { ModelPreset, LlamaConfig, SyntheticStatusData, PresetTag } from "./modelPanelTypes";
import { basename, formatQuotaRenewal, extractTags, formatContext, extractSpeed, formatFileSize } from "./modelPanelTypes";
import classes from "./ModelPanel.module.css";

const TAG_CLASS: Record<PresetTag, string> = {
  thinking: classes.tagThinking,
  coding: classes.tagCoding,
  reasoning: classes.tagReasoning,
  "tool use": classes.tagToolUse,
  agentic: classes.tagAgentic,
  uncensored: classes.tagUncensored,
  moe: classes.tagMoe,
};

/* ── ModelPanel ─────────────────────────────────────────────────── */

export function ModelPanel() {
  // Preset state
  const [presets, setPresets] = useState<ModelPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [swapping, setSwapping] = useState(false);
  const [localOpen, setLocalOpen] = useState(true);
  const [remoteOpen, setRemoteOpen] = useState(false);

  // Inference config
  const [config, setConfig] = useState<LlamaConfig | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const autoFilledRef = useRef(false);

  // Synthetic state
  const [syntheticStatus, setSyntheticStatus] = useState<SyntheticStatusData | null>(null);

  // Store
  const authToken = useAppStore((s) => s.authToken);
  const [debouncedToken] = useDebouncedValue(authToken, 500);
  const setModel = useAppStore((s) => s.setModel);
  const setAuthToken = useAppStore((s) => s.setAuthToken);

  // Llama status from global store (SSE subscription runs in AppLayout)
  const llamaStatus = useAppStore((s) => s.llamaStatus);
  const llamaError = useAppStore((s) => s.llamaError);

  const activePreset = presets.find((p) => p.id === activePresetId);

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
  const setSyntheticQuota = useAppStore((s) => s.setSyntheticQuota);
  useEffect(() => {
    apiFetch("/api/synthetic/status")
      .then((r) => {
        if (r.ok) return r.json();
        throw new Error();
      })
      .then((data) => {
        setSyntheticStatus(data);
        setSyntheticQuota(data.quota ?? null);
      })
      .catch(() => {
        setSyntheticStatus({ connected: false, error: "Unreachable" });
        setSyntheticQuota(null);
      });
  }, [debouncedToken, setSyntheticQuota]);

  // Sync model identity + remote flag + context size to appStore
  const setPresetIsRemote = useAppStore((s) => s.setPresetIsRemote);
  const setStreamingStats = useAppStore((s) => s.setStreamingStats);
  useEffect(() => {
    if (!activePreset) return;
    setPresetIsRemote(activePreset.remote === true);
    if (activePreset.remote && activePreset.remoteModelId) {
      setModel(activePreset.remoteModelId, activePreset.label);
    } else {
      setModel(activePreset.id, activePreset.label);
    }
    if (activePreset.contextSize) {
      setStreamingStats({ contextMax: activePreset.contextSize });
    }
  }, [activePreset, setModel, setPresetIsRemote, setStreamingStats]);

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

  const { handleAction, actionLoading } = useLlamaActions();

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
  const isActiveRemote = activePreset?.remote === true;

  /* ── Render ────────────────────────────────────────────────── */

  if (presets.length === 0) {
    return (
      <div className={classes.root}>
        <Loader size="xs" />
      </div>
    );
  }

  const localPresets = presets.filter((p) => !p.remote);
  const remotePresets = presets.filter((p) => p.remote);

  return (
    <div className={classes.root}>
      {/* ── Status row ── */}
      <div className={classes.sectionRow}>
        <div className={classes.sectionMeta}>
          <div
            className={classes.statusPulse}
            data-status={isActiveRemote
              ? (syntheticStatus?.connected ? "connected" : "offline")
              : llamaStatus
            }
          />
          <span className={classes.statusText}>
            {isActiveRemote
              ? (syntheticStatus?.connected ? "connected" : "offline")
              : llamaStatus
            }
          </span>
          {!isActiveRemote && config && (
            <span className={classes.statusTextMuted}>:{config.port}</span>
          )}
        </div>
      </div>

      {/* ── Preset list ── */}
      <div className={classes.presetList}>
        {localPresets.length > 0 && (
          <>
            <button
              type="button"
              className={classes.presetGroupLabel}
              onClick={() => setLocalOpen((o) => !o)}
            >
              <span>Local</span>
              <span className={classes.groupChevron} data-open={localOpen || undefined}>
                <IconChevronRight size={11} />
              </span>
            </button>
            {localOpen && localPresets.map((p) => {
              const tags = extractTags(p);
              const ctx = formatContext(p.contextSize);
              const speed = extractSpeed(p.description);
              const fileSize = formatFileSize(p.modelFileSize);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={classes.presetItem}
                  data-active={p.id === activePresetId || undefined}
                  disabled={swapping}
                  onClick={() => handleSwap(p.id)}
                >
                  <span className={classes.presetRadio} />
                  <span className={classes.presetInfo}>
                    <span className={classes.presetHeader}>
                      <span className={classes.presetName}>{p.label}</span>
                      <span className={classes.presetMeta}>
                        {speed && <span className={classes.presetSpeed}>{speed}</span>}
                        {fileSize && <span className={classes.presetFileSize}>{fileSize}</span>}
                        {ctx && <span className={classes.presetCtx}>{ctx}</span>}
                      </span>
                    </span>
                    {tags.length > 0 && (
                      <span className={classes.presetTags}>
                        {tags.map((t) => (
                          <span key={t} className={TAG_CLASS[t]}>{t}</span>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </>
        )}
        {remotePresets.length > 0 && (
          <>
            <button
              type="button"
              className={classes.presetGroupLabel}
              onClick={() => setRemoteOpen((o) => !o)}
            >
              <span>Remote</span>
              <span className={classes.groupChevron} data-open={remoteOpen || undefined}>
                <IconChevronRight size={11} />
              </span>
            </button>
            {remoteOpen && remotePresets.map((p) => {
              const isActive = p.id === activePresetId;
              const isDisabled = swapping || (!syntheticStatus?.connected && !isActive);
              const tags = extractTags(p);
              const ctx = formatContext(p.contextSize);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={classes.presetItem}
                  data-active={isActive || undefined}
                  disabled={isDisabled}
                  onClick={() => handleSwap(p.id)}
                >
                  <span className={classes.presetRadio} />
                  <span className={classes.presetInfo}>
                    <span className={classes.presetHeader}>
                      <span className={classes.presetName}>{p.label}</span>
                      <span className={classes.presetMeta}>
                        {ctx && <span className={classes.presetCtx}>{ctx}</span>}
                      </span>
                    </span>
                    {tags.length > 0 && (
                      <span className={classes.presetTags}>
                        {tags.map((t) => (
                          <span key={t} className={TAG_CLASS[t]}>{t}</span>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </>
        )}
      </div>

      {/* ── Local controls (only when local preset active) ── */}
      {!isActiveRemote && (
        <>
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
            <div className={classes.configStrip}>
              <span className={classes.configPair}>
                <span className={classes.configKey}>bin</span>
                <Tooltip label={config.binary}>
                  <span className={classes.configVal}>{basename(config.binary)}</span>
                </Tooltip>
              </span>
              <span className={classes.configPair}>
                <span className={classes.configKey}>model</span>
                <Tooltip label={config.model}>
                  <span className={classes.configVal}>{basename(config.model)}</span>
                </Tooltip>
              </span>
              {config.extraArgs.length > 0 && (
                <span className={classes.configPair}>
                  <span className={classes.configKey}>flags</span>
                  <Tooltip label={config.extraArgs.join(" ")}>
                    <span className={classes.configVal}>{config.extraArgs.join(" ")}</span>
                  </Tooltip>
                </span>
              )}
            </div>
          )}
        </>
      )}

      {/* ── Remote controls (only when remote preset active) ── */}
      {isActiveRemote && (
        <>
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
        </>
      )}

      {swapping && (
        <div className={classes.swapIndicator}>
          <IconLoader2 size={12} className={classes.spinIcon} />
          Swapping model...
        </div>
      )}
    </div>
  );
}
