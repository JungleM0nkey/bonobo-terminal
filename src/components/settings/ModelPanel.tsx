import { useState, useEffect, useCallback, useRef } from "react";
import { Button, Tooltip, Loader } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { FEEDBACK_RESET_MS } from "../../config/timing";
import {
  IconPower,
  IconCopy,
  IconChevronRight,
  IconBulb,
  IconBraces,
  IconRoute,
  IconTool,
  IconRobot,
  IconShieldOff,
  IconHexagons,
  IconEye,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { useAppStore } from "../../stores/appStore";
import { useLlamaActions } from "../../hooks/useLlamaActions";
import type { ModelPreset, LlamaConfig, SyntheticStatusData, PresetTag } from "./modelPanelTypes";
import { formatQuotaRenewal, extractTags, formatContext, extractSpeed, formatFileSize } from "./modelPanelTypes";
import { InferenceTuning } from "./InferenceTuning";
import classes from "./ModelPanel.module.css";

const TAG_META: Record<PresetTag, { cls: string; icon: React.ReactNode }> = {
  thinking: { cls: classes.tagThinking, icon: <IconBulb size={11} stroke={2} /> },
  coding: { cls: classes.tagCoding, icon: <IconBraces size={11} stroke={2} /> },
  reasoning: { cls: classes.tagReasoning, icon: <IconRoute size={11} stroke={2} /> },
  "tool use": { cls: classes.tagToolUse, icon: <IconTool size={11} stroke={2} /> },
  agentic: { cls: classes.tagAgentic, icon: <IconRobot size={11} stroke={2} /> },
  uncensored: { cls: classes.tagUncensored, icon: <IconShieldOff size={11} stroke={2} /> },
  moe: { cls: classes.tagMoe, icon: <IconHexagons size={11} stroke={2} /> },
  vision: { cls: classes.tagVision, icon: <IconEye size={11} stroke={2} /> },
};

/* ── ModelPanel ─────────────────────────────────────────────────── */

export function ModelPanel() {
  // Preset state
  const [presets, setPresets] = useState<ModelPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [swapping, setSwapping] = useState(false);
  const [localOpen, setLocalOpen] = useState<boolean | null>(null);
  const [remoteOpen, setRemoteOpen] = useState<boolean | null>(null);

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

  // Smart default: if remote is active and local is stopped, open Remote collapsed Local
  const initedRef = useRef(false);
  useEffect(() => {
    if (initedRef.current || !activePreset) return;
    initedRef.current = true;
    const isRemote = activePreset.remote === true;
    setLocalOpen(!isRemote);
    setRemoteOpen(isRemote);
  }, [activePreset]);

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

  // Sync model identity + remote flag + vision flag + context size to appStore
  const setPresetIsRemote = useAppStore((s) => s.setPresetIsRemote);
  const setPresetSupportsVision = useAppStore((s) => s.setPresetSupportsVision);
  const setStreamingStats = useAppStore((s) => s.setStreamingStats);
  useEffect(() => {
    if (!activePreset) return;
    setPresetIsRemote(activePreset.remote === true);
    setPresetSupportsVision(activePreset.vision === true);
    if (activePreset.remote && activePreset.remoteModelId) {
      setModel(activePreset.remoteModelId, activePreset.label);
    } else {
      setModel(activePreset.id, activePreset.label);
    }
    if (activePreset.contextSize) {
      setStreamingStats({ contextMax: activePreset.contextSize });
    }
  }, [activePreset, setModel, setPresetIsRemote, setPresetSupportsVision, setStreamingStats]);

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

  const { handleAction } = useLlamaActions();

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
      {/* ── Preset list ── */}
      <div className={classes.presetList}>
        {localPresets.length > 0 && (
          <>
            <button
              type="button"
              className={classes.presetGroupLabel}
              onClick={() => setLocalOpen((o) => !(o ?? false))}
            >
              <span className={classes.groupLabelLeft}>
                <span>Local</span>
                <span className={classes.groupStatus}>
                  <span className={classes.statusPulse} data-status={llamaStatus} />
                  {llamaStatus}
                  {config && <span className={classes.statusTextMuted}>:{config.port}</span>}
                </span>
              </span>
              <span className={classes.groupChevron} data-open={localOpen || undefined}>
                <IconChevronRight size={11} />
              </span>
            </button>
            {localOpen && localPresets.map((p) => {
              const tags = extractTags(p);
              const ctx = formatContext(p.contextSize);
              const speed = extractSpeed(p.description);
              const fileSize = formatFileSize(p.modelFileSize);
              const isActive = p.id === activePresetId;
              const isLoading = isActive && (swapping || llamaStatus === "starting");
              return (
                <button
                  key={p.id}
                  type="button"
                  className={classes.presetItem}
                  data-active={isActive || undefined}
                  data-loading={isLoading || undefined}
                  disabled={swapping}
                  onClick={() => handleSwap(p.id)}
                >
                  <span className={classes.presetInfo}>
                    <span className={classes.presetHeader}>
                      <span className={classes.presetNameRow}>
                        <span className={classes.presetName}>{p.label}</span>
                        {fileSize && <span className={classes.presetFileSize}>{fileSize}</span>}
                      </span>
                      <span className={classes.presetMeta}>
                        {speed && <span className={classes.presetSpeed}>{speed}</span>}
                        {ctx && <span className={classes.presetCtx}>{ctx}</span>}
                      </span>
                    </span>
                    {tags.length > 0 && (
                      <span className={classes.presetTags}>
                        {tags.map((t) => (
                          <Tooltip key={t} label={t} position="top" withArrow openDelay={300}><span className={TAG_META[t].cls}>{TAG_META[t].icon}</span></Tooltip>
                        ))}
                      </span>
                    )}
                  </span>
                  {isActive && isRunning && (
                    <span className={classes.presetStopZone} onClick={(e) => e.stopPropagation()}>
                      <Tooltip label="Stop model">
                        <span className={classes.presetStop} role="button" onClick={() => handleAction("stop")}>
                          <IconPower size={13} />
                        </span>
                      </Tooltip>
                    </span>
                  )}
                  {isLoading && (
                    <span className={classes.presetLoadingBar} />
                  )}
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
              onClick={() => setRemoteOpen((o) => !(o ?? false))}
            >
              <span className={classes.groupLabelLeft}>
                <span>Remote</span>
                {isActiveRemote && (
                  <span className={classes.groupStatus}>
                    <span
                      className={classes.statusPulse}
                      data-status={syntheticStatus?.connected ? "connected" : "offline"}
                    />
                    {syntheticStatus?.connected ? "connected" : "offline"}
                  </span>
                )}
              </span>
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
                          <Tooltip key={t} label={t} position="top" withArrow openDelay={300}><span className={TAG_META[t].cls}>{TAG_META[t].icon}</span></Tooltip>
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
          {llamaError && (
            <div className={classes.errorText}>{llamaError}</div>
          )}

          {config?.authToken && !authToken && (
            <div className={classes.controls}>
              <Tooltip label={tokenCopied ? "Copied & applied!" : "Copy token and fill auth field"}>
                <Button
                  style={{ fontFamily: "var(--font-mono)", fontSize: 10 }}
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

          {/* ── Inference Tuning (config + override flags) ── */}
          <InferenceTuning
            presetId={activePresetId}
            isRemote={false}
            isRunning={llamaStatus === "running"}
            onRestartNeeded={() => handleAction("restart")}
            config={config}
          />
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

    </div>
  );
}
