import { useState, useEffect, useCallback, useRef } from "react";
import { Button, Tooltip, Loader, PasswordInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { FEEDBACK_RESET_MS } from "../../config/timing";
import {
  IconPower,
  IconCopy,
  IconBulb,
  IconBraces,
  IconRoute,
  IconTool,
  IconRobot,
  IconShieldOff,
  IconHexagons,
  IconEye,
  IconChevronDown,
  IconRefresh,
  IconGauge,
} from "@tabler/icons-react";
import { useVram } from "../../hooks/useVram";
import { apiFetch } from "../../services/api";
import { useAppStore } from "../../stores/appStore";
import { useLlamaActions } from "../../hooks/useLlamaActions";
import type { ModelPreset, LlamaConfig, SyntheticStatusData, PresetTag, CrashRecord } from "./modelPanelTypes";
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

/* ── Provider status type ──────────────────────────────────────── */

interface ProviderStatus {
  connected: boolean;
  error?: string;
  needsKey?: boolean;
  quota?: { limit: number; requests: number; renewsAt: string } | null;
}

/* ── ModelPanel ─────────────────────────────────────────────────── */

interface ModelPanelProps {
  mode: "local" | "remote";
}

export function ModelPanel({ mode }: ModelPanelProps) {
  // Preset state
  const [presets, setPresets] = useState<ModelPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [swapping, setSwapping] = useState(false);
  const [localCollapsed, setLocalCollapsed] = useState(true);
  const resources = useVram();

  // Inference config
  const [config, setConfig] = useState<LlamaConfig | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const autoFilledRef = useRef(false);
  const initialFetchDoneRef = useRef(false);

  // Per-provider status
  const [providerStatuses, setProviderStatuses] = useState<Record<string, ProviderStatus>>({});
  const [collapsedProviders, setCollapsedProviders] = useState<Record<string, boolean>>({});

  // Per-provider usage/spending (for providers with pricing)
  const [providerUsage, setProviderUsage] = useState<Record<string, { spent: number; budget: number; inputTokens: number; outputTokens: number }>>({});

  // Speed test (per-preset map so results persist across restarts)
  const [speedTestRunning, setSpeedTestRunning] = useState(false);
  const [measuredSpeeds, setMeasuredSpeeds] = useState<Record<string, number>>({});

  // Synthetic quota (kept for backward compat with appStore)
  const [syntheticStatus, setSyntheticStatus] = useState<SyntheticStatusData | null>(null);

  // API key inputs per provider (debounced auto-save)
  const [apiKeyInputs, setApiKeyInputs] = useState<Record<string, string>>({});
  const [apiKeySaving, setApiKeySaving] = useState<Record<string, boolean>>({});
  const [debouncedApiKeys] = useDebouncedValue(apiKeyInputs, 800);

  // Crash history
  const [crashHistory, setCrashHistory] = useState<CrashRecord[]>([]);
  const [crashExpanded, setCrashExpanded] = useState(false);

  // Store
  const authToken = useAppStore((s) => s.authToken);
  const [debouncedToken] = useDebouncedValue(authToken, 500);
  const setModel = useAppStore((s) => s.setModel);
  const setAuthToken = useAppStore((s) => s.setAuthToken);

  // Llama status from global store (SSE subscription runs in AppLayout)
  const llamaStatus = useAppStore((s) => s.llamaStatus);
  const llamaError = useAppStore((s) => s.llamaError);
  const presetSynced = useAppStore((s) => s.presetSynced);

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
    if (!initialFetchDoneRef.current) {
      initialFetchDoneRef.current = true;
      if (presetSynced) return;
    }
    fetchState();
  }, [fetchState, debouncedToken, presetSynced]);

  // Fetch crash history when entering error state
  useEffect(() => {
    if (llamaStatus !== "error") {
      setCrashHistory([]);
      return;
    }
    apiFetch("/api/llama/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.crashHistory) setCrashHistory(data.crashHistory);
      })
      .catch(() => {});
  }, [llamaStatus]);

  // Fetch provider statuses for all unique remote providers
  const fetchProviderStatuses = useCallback(async () => {
    const remotePresets = presets.filter((p) => p.remote);
    const providers = [...new Set(remotePresets.map((p) => p.provider).filter(Boolean))] as string[];

    // Synthetic uses the legacy endpoint (has quota data)
    const results: Record<string, ProviderStatus> = {};

    await Promise.all(
      providers.map(async (provider) => {
        try {
          if (provider === "Synthetic") {
            const res = await apiFetch("/api/synthetic/status");
            if (res.ok) {
              const data = await res.json();
              results[provider] = data;
              setSyntheticStatus(data);
            } else {
              results[provider] = { connected: false, error: "Unreachable" };
            }
          } else {
            const res = await apiFetch(`/api/synthetic/provider-status/${encodeURIComponent(provider)}`);
            if (res.ok) {
              results[provider] = await res.json();
            } else {
              results[provider] = { connected: false, error: "Unreachable" };
            }
          }
        } catch {
          results[provider] = { connected: false, error: "Unreachable" };
        }
      }),
    );

    setProviderStatuses(results);

    // Fetch usage/spending for providers that have pricing
    const pricedProviders = [...new Set(
      remotePresets.filter((p) => p.pricing).map((p) => p.provider).filter(Boolean),
    )] as string[];
    const usageResults: Record<string, { spent: number; budget: number; inputTokens: number; outputTokens: number }> = {};
    await Promise.all(
      pricedProviders.map(async (provider) => {
        try {
          const res = await apiFetch(`/api/synthetic/usage/${encodeURIComponent(provider)}`);
          if (res.ok) usageResults[provider] = await res.json();
        } catch { /* ignore */ }
      }),
    );
    setProviderUsage(usageResults);
  }, [presets]);

  const setSyntheticQuota = useAppStore((s) => s.setSyntheticQuota);
  useEffect(() => {
    if (presets.length > 0) {
      fetchProviderStatuses();
    }
  }, [fetchProviderStatuses, debouncedToken, presets.length]);

  // Refresh usage after streaming completes
  const streamingCount = useAppStore((s) => s.streamingConversations.size);
  useEffect(() => {
    // When streaming count drops (a response finished), refresh usage
    if (streamingCount === 0 && presets.length > 0) {
      const pricedProviders = [...new Set(
        presets.filter((p) => p.remote && p.pricing).map((p) => p.provider).filter(Boolean),
      )] as string[];
      for (const provider of pricedProviders) {
        apiFetch(`/api/synthetic/usage/${encodeURIComponent(provider)}`)
          .then(async (res) => {
            if (res.ok) {
              const data = await res.json();
              setProviderUsage((s) => ({ ...s, [provider]: data }));
            }
          })
          .catch(() => {});
      }
    }
  }, [streamingCount, presets]);

  // Sync Synthetic quota to appStore
  useEffect(() => {
    setSyntheticQuota(syntheticStatus?.quota ?? null);
  }, [syntheticStatus, setSyntheticQuota]);

  // Sync model identity + remote flag + vision flag + context size to appStore
  const setPresetIsRemote = useAppStore((s) => s.setPresetIsRemote);
  const setPresetSupportsVision = useAppStore((s) => s.setPresetSupportsVision);
  const setPresetProvider = useAppStore((s) => s.setPresetProvider);
  const setPresetPricing = useAppStore((s) => s.setPresetPricing);
  const setStreamingStats = useAppStore((s) => s.setStreamingStats);
  useEffect(() => {
    if (!activePreset) return;
    setPresetIsRemote(activePreset.remote === true);
    setPresetSupportsVision(activePreset.vision === true);
    setPresetProvider(activePreset.provider ?? null);
    setPresetPricing(activePreset.pricing ?? null);
    if (activePreset.remote && activePreset.remoteModelId) {
      setModel(activePreset.remoteModelId, activePreset.label);
    } else {
      setModel(activePreset.id, activePreset.label);
    }
    if (activePreset.contextSize) {
      setStreamingStats({ contextMax: activePreset.contextSize });
    }
  }, [activePreset, setModel, setPresetIsRemote, setPresetSupportsVision, setPresetProvider, setPresetPricing, setStreamingStats]);

  /* ── Actions ───────────────────────────────────────────────── */

  const handleSwap = useCallback(
    async (presetId: string) => {
      // Skip if already running/starting with this preset (no-op swap).
      // Allow re-selection when stopped so clicking a persisted preset starts it.
      const running = llamaStatus === "running" || llamaStatus === "starting" || llamaStatus === "stopping";
      if (!presetId || (presetId === activePresetId && running)) return;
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
    [activePresetId, llamaStatus],
  );

  const { handleAction, actionLoading } = useLlamaActions();

  const handleCopyToken = useCallback(() => {
    if (!config?.authToken) return;
    setAuthToken(config.authToken);
    navigator.clipboard.writeText(config.authToken).catch(() => {});
    setTokenCopied(true);
    setTimeout(() => setTokenCopied(false), FEEDBACK_RESET_MS);
  }, [config, setAuthToken]);

  const handleSpeedTest = useCallback(async () => {
    if (speedTestRunning || llamaStatus !== "running" || !activePresetId) return;
    setSpeedTestRunning(true);
    try {
      const res = await apiFetch("/api/llama/speed-test", { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        setMeasuredSpeeds((prev) => ({ ...prev, [activePresetId]: data.tokensPerSecond }));
      }
    } catch {
      // silently fail — user can retry
    } finally {
      setSpeedTestRunning(false);
    }
  }, [speedTestRunning, llamaStatus, activePresetId]);

  // Auto-fill auth token on first load
  useEffect(() => {
    if (!autoFilledRef.current && config?.authToken && !authToken) {
      setAuthToken(config.authToken);
      autoFilledRef.current = true;
    }
  }, [config, authToken, setAuthToken]);

  // Auto-save API keys after debounce
  const savedKeysRef = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const [provider, key] of Object.entries(debouncedApiKeys)) {
      const trimmed = key?.trim();
      if (!trimmed || trimmed === savedKeysRef.current[provider]) continue;
      savedKeysRef.current[provider] = trimmed;

      setApiKeySaving((s) => ({ ...s, [provider]: true }));
      apiFetch("/api/synthetic/api-key", {
        method: "PUT",
        body: JSON.stringify({ provider, apiKey: trimmed }),
      })
        .then(async (res) => {
          if (res.ok) {
            const data = await res.json();
            setProviderStatuses((s) => ({
              ...s,
              [provider]: { connected: data.connected, error: data.error },
            }));
          }
        })
        .catch(() => {})
        .finally(() => {
          setApiKeySaving((s) => ({ ...s, [provider]: false }));
        });
    }
  }, [debouncedApiKeys]);

  const isRunning = llamaStatus === "running" || llamaStatus === "starting" || llamaStatus === "stopping";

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

  // Group remote presets by provider
  const providerGroups: { provider: string; presets: ModelPreset[] }[] = [];
  const seen = new Set<string>();
  for (const p of remotePresets) {
    const prov = p.provider ?? "Unknown";
    if (!seen.has(prov)) {
      seen.add(prov);
      providerGroups.push({ provider: prov, presets: remotePresets.filter((r) => (r.provider ?? "Unknown") === prov) });
    }
  }

  return (
    <div className={classes.root}>
      {/* ── Local mode ── */}
      {mode === "local" && (() => {
        const effectiveActiveId = isRunning ? activePresetId : null;
        const activeLocal = effectiveActiveId ? localPresets.find((p) => p.id === effectiveActiveId) : null;
        const inactivePresets = activeLocal ? localPresets.filter((p) => p.id !== effectiveActiveId) : localPresets;
        const showOthers = !localCollapsed || !activeLocal;

        const renderCard = (p: ModelPreset) => {
          const tags = extractTags(p);
          const ctx = formatContext(p.contextSize);
          const staticSpeed = extractSpeed(p.description);
          const fileSize = formatFileSize(p.modelFileSize);
          const isActive = p.id === effectiveActiveId;
          const isLoading = p.id === activePresetId && (swapping || llamaStatus === "starting" || llamaStatus === "stopping");
          const presetMeasured = measuredSpeeds[p.id];
          const displaySpeed = isActive && presetMeasured ? `${presetMeasured} t/s` : staticSpeed;
          return (
            <button
              type="button"
              className={classes.presetItem}
              data-active={isActive || undefined}
              data-loading={isLoading || undefined}
              disabled={swapping || llamaStatus === "stopping"}
              onClick={() => { handleSwap(p.id); setLocalCollapsed(true); }}
            >
              <span className={classes.presetInfo}>
                <span className={classes.presetHeader}>
                  <span className={classes.presetNameRow}>
                    <span className={classes.presetName}>{p.label}</span>
                    {fileSize && <span className={classes.presetFileSize}>{fileSize}</span>}
                  </span>
                  <span className={classes.presetMeta}>
                    {displaySpeed && <span className={classes.presetSpeed}>{displaySpeed}</span>}
                    {ctx && <span className={classes.presetCtx}>{ctx}</span>}
                  </span>
                </span>
                {p.briefDescription && <span className={classes.presetDesc}>{p.briefDescription}</span>}
                {tags.length > 0 && (
                  <span className={classes.presetTags}>
                    {tags.map((t) => (
                      <Tooltip key={t} label={t} position="top" withArrow openDelay={300}><span className={TAG_META[t].cls}>{TAG_META[t].icon}</span></Tooltip>
                    ))}
                  </span>
                )}
              </span>
              {isLoading && <span className={classes.presetLoadingBar} />}
            </button>
          );
        };

        return (
          <>
            <div className={classes.presetList}>
              <span className={classes.groupStatus} style={{ padding: "6px 10px 4px" }}>
                <span className={classes.statusPulse} data-status={llamaStatus} />
                {llamaStatus}
                {config && <span className={classes.statusTextMuted}>:{config.port}</span>}
                {activeLocal && inactivePresets.length > 0 && (
                  <button
                    type="button"
                    className={classes.collapseToggle}
                    onClick={() => setLocalCollapsed((c) => !c)}
                  >
                    {showOthers ? "Hide" : `${inactivePresets.length} more`}
                    <IconChevronDown size={10} className={classes.collapseChevron} data-open={showOthers || undefined} />
                  </button>
                )}
              </span>

              {/* Active preset — always visible at top */}
              {activeLocal && (
                <>
                  {renderCard(activeLocal)}
                  {resources && (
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
                        {isRunning && (() => {
                          const isStopping = llamaStatus === "stopping" || actionLoading === "stop";
                          const actionsDisabled = isStopping || !!actionLoading;
                          return (
                            <span className={classes.resourceActions} data-disabled={isStopping || undefined}>
                              <Tooltip label={speedTestRunning ? "Benchmarking..." : "Measure speed"}>
                                <span
                                  className={classes.presetStop}
                                  data-loading={speedTestRunning || undefined}
                                  role="button"
                                  onClick={actionsDisabled || speedTestRunning ? undefined : () => handleSpeedTest()}
                                >
                                  {speedTestRunning ? <Loader size={10} color="var(--mantine-color-dimmed)" /> : <IconGauge size={12} />}
                                </span>
                              </Tooltip>
                              <Tooltip label="Restart model">
                                <span
                                  className={classes.presetStop}
                                  data-loading={actionLoading === "restart" || undefined}
                                  role="button"
                                  onClick={actionsDisabled ? undefined : () => handleAction("restart")}
                                >
                                  {actionLoading === "restart" ? <Loader size={10} color="var(--mantine-color-dimmed)" /> : <IconRefresh size={12} />}
                                </span>
                              </Tooltip>
                              <Tooltip label={isStopping ? "Stopping..." : "Stop model"}>
                                <span
                                  className={classes.presetStop}
                                  data-loading={isStopping || undefined}
                                  role="button"
                                  onClick={actionsDisabled ? undefined : () => handleAction("stop")}
                                >
                                  {isStopping ? <Loader size={10} color="var(--mantine-color-dimmed)" /> : <IconPower size={12} />}
                                </span>
                              </Tooltip>
                            </span>
                          );
                        })()}
                      </span>
                    </div>
                  )}
                </>
              )}

              {/* Inactive presets — animated collapse/expand */}
              {inactivePresets.length > 0 && (
                <div className={classes.inactiveGroup} data-open={showOthers || undefined}>
                  <div className={classes.inactiveGroupInner}>
                    {inactivePresets.map((p) => (
                      <div key={p.id}>{renderCard(p)}</div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {llamaStatus === "error" && (
              <>
                {llamaError && (
                  <div className={classes.errorText}>{llamaError}</div>
                )}
                {crashHistory.length > 0 && (() => {
                  const latest = crashHistory[crashHistory.length - 1];
                  const uptimeSec = Math.round(latest.uptimeMs / 1000);
                  const uptimeLabel = uptimeSec < 60
                    ? `${uptimeSec}s`
                    : `${Math.floor(uptimeSec / 60)}m ${uptimeSec % 60}s`;
                  return (
                    <div className={classes.crashDetail}>
                      <div className={classes.crashSummary}>
                        <span className={classes.crashSignal}>{latest.signal}</span>
                        <span className={classes.crashMeta}>
                          uptime {uptimeLabel}
                          {latest.presetId && ` \u00b7 ${latest.presetId}`}
                          {latest.autoRestarted && " \u00b7 auto-restarted"}
                        </span>
                        {crashHistory.length > 1 && (
                          <button
                            type="button"
                            className={classes.crashToggle}
                            onClick={() => setCrashExpanded((v) => !v)}
                          >
                            {crashExpanded ? "hide" : `+${crashHistory.length - 1} more`}
                          </button>
                        )}
                      </div>
                      {crashExpanded && (
                        <div className={classes.crashList}>
                          {[...crashHistory].reverse().slice(1).map((cr) => {
                            const s = Math.round(cr.uptimeMs / 1000);
                            const ul = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
                            return (
                              <div key={cr.timestamp} className={classes.crashListItem}>
                                <span>{new Date(cr.timestamp).toLocaleTimeString()}</span>
                                <span>{cr.signal}</span>
                                <span>up {ul}</span>
                                {cr.presetId && <span>{cr.presetId}</span>}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </>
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

            <InferenceTuning
              presetId={activePresetId}
              isRemote={false}
              isRunning={llamaStatus === "running"}
              onRestartNeeded={() => handleAction("restart")}
            />
          </>
        );
      })()}

      {/* ── Remote mode ── */}
      {mode === "remote" && (
        <>
          {providerGroups.map(({ provider, presets: groupPresets }) => {
            const status = providerStatuses[provider];
            const isConnected = status?.connected === true;
            const collapsed = collapsedProviders[provider] ?? false;
            const synQuota = provider === "Synthetic" ? syntheticStatus?.quota : null;
            const usage = providerUsage[provider];

            // Build usage summary for the header
            let usageSummary: string | null = null;
            if (synQuota) {
              usageSummary = `${synQuota.requests}/${synQuota.limit} \u00b7 ${formatQuotaRenewal(synQuota.renewsAt)}`;
            } else if (usage && usage.budget > 0) {
              const remaining = Math.max(0, usage.budget - usage.spent);
              usageSummary = `$${usage.spent.toFixed(2)} / $${usage.budget.toFixed(0)} \u00b7 $${remaining.toFixed(2)} left`;
            }

            return (
              <div key={provider} className={classes.providerSection}>
                <div className={classes.presetList}>
                  {/* Collapsible provider header with usage */}
                  <button
                    type="button"
                    className={classes.presetGroupLabel}
                    onClick={() => setCollapsedProviders((s) => ({ ...s, [provider]: !collapsed }))}
                  >
                    <span className={classes.groupLabelLeft}>
                      <span
                        className={classes.statusPulse}
                        data-status={isConnected ? "connected" : "offline"}
                      />
                      {provider}
                    </span>
                    <span className={classes.groupStatus}>
                      {usageSummary && <span className={classes.quotaText}>{usageSummary}</span>}
                      {!usageSummary && (
                        <span className={classes.statusTextMuted}>
                          {isConnected ? "connected" : status?.needsKey ? "no key" : "offline"}
                        </span>
                      )}
                      <IconChevronDown size={10} className={classes.groupChevron} data-open={!collapsed || undefined} />
                    </span>
                  </button>

                  {/* Collapsible model list */}
                  {!collapsed && groupPresets.map((p) => {
                    const isActive = p.id === activePresetId;
                    const isDisabled = swapping || (!isConnected && !isActive);
                    const tags = extractTags(p);
                    const ctx = formatContext(p.contextSize);
                    const cost = p.pricing
                      ? `$${p.pricing.inputPerMillion}/$${p.pricing.outputPerMillion} per M`
                      : null;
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
                              {cost && <Tooltip label="Input / Output per million tokens" openDelay={400}><span className={classes.presetCost}>{cost}</span></Tooltip>}
                              {ctx && <span className={classes.presetCtx}>{ctx}</span>}
                            </span>
                          </span>
                          {p.briefDescription && <span className={classes.presetDesc}>{p.briefDescription}</span>}
                          <span className={classes.presetBottomRow}>
                            {tags.length > 0 && (
                              <span className={classes.presetTags}>
                                {tags.map((t) => (
                                  <Tooltip key={t} label={t} position="top" withArrow openDelay={300}><span className={TAG_META[t].cls}>{TAG_META[t].icon}</span></Tooltip>
                                ))}
                              </span>
                            )}
                            <span className={classes.presetProvider}>{provider}</span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* API key input — always visible, auto-saves on paste/type */}
                {!collapsed && (
                  <div className={classes.apiKeyRow}>
                    <PasswordInput
                      placeholder={isConnected ? "Key set (paste to replace)" : `${provider} API key`}
                      value={apiKeyInputs[provider] ?? ""}
                      onChange={(e) => {
                        const val = e.currentTarget.value;
                        setApiKeyInputs((s) => ({ ...s, [provider]: val }));
                      }}
                      size="xs"
                      style={{ flex: 1 }}
                      styles={{
                        input: {
                          fontFamily: "var(--font-mono)",
                          fontSize: "10px",
                          borderRadius: 0,
                        },
                      }}
                    />
                    {apiKeySaving[provider] && <Loader size={12} />}
                  </div>
                )}

                {/* Error display (hide when it's just "no key set") */}
                {!collapsed && status && !isConnected && status.error && !status.needsKey && (
                  <div className={classes.errorText}>{status.error}</div>
                )}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
