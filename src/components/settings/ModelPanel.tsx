import { useState, useEffect, useCallback, useRef } from "react";
import { Button, Tooltip, Loader } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { FEEDBACK_RESET_MS } from "../../config/timing";
import { IconCopy, IconChevronDown } from "@tabler/icons-react";
import { useVram } from "../../hooks/useVram";
import { apiFetch } from "../../services/api";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useLlamaActions } from "../../hooks/useLlamaActions";
import type { ModelPreset, LlamaConfig, SyntheticStatusData, CrashRecord } from "./modelPanelTypes";
import { InferenceTuning } from "./InferenceTuning";
import { SpeedTestModal } from "./SpeedTestModal";
import { PresetCard } from "./PresetCard.js";
import { ResourceBar } from "./ResourceBar.js";
import { CrashHistoryPanel } from "./CrashHistoryPanel.js";
import { ProviderGroup } from "./ProviderGroup.js";
import type { ProviderStatus } from "./ProviderGroup.js";
import classes from "./ModelPanel.module.css";

/* ── ModelPanel ─────────────────────────────────────────────────── */

interface ModelPanelProps {
  mode: "local" | "remote";
}

export function ModelPanel({ mode }: ModelPanelProps) {
  // Preset state
  const [presets, setPresets] = useState<ModelPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [swapping, setSwapping] = useState(false);
  const [swapError, setSwapError] = useState<string | null>(null);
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

  // Speed test modal + persisted results
  const [speedModalOpen, setSpeedModalOpen] = useState(false);
  const [measuredSpeeds, setMeasuredSpeeds] = useState<Record<string, number>>({});

  // Synthetic quota (kept for backward compat with uiStore)
  const [syntheticStatus, setSyntheticStatus] = useState<SyntheticStatusData | null>(null);

  // Crash history
  const [crashHistory, setCrashHistory] = useState<CrashRecord[]>([]);

  // Fetch error state
  const [fetchError, setFetchError] = useState(false);

  // Store
  const authToken = useSettingsStore((s) => s.authToken);
  const [debouncedToken] = useDebouncedValue(authToken, 500);
  const setAuthToken = useSettingsStore((s) => s.setAuthToken);

  // Llama status from global store (SSE subscription runs in AppLayout)
  const llamaStatus = useUIStore((s) => s.llamaStatus);
  const llamaError = useUIStore((s) => s.llamaError);
  const presetSynced = useUIStore((s) => s.presetSynced);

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
        setFetchError(false);
      }
    } catch (e) {
      console.debug("[ModelPanel] server not available:", e);
      setFetchError(true);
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

  const setSyntheticQuota = useUIStore((s) => s.setSyntheticQuota);
  useEffect(() => {
    if (presets.length > 0) {
      fetchProviderStatuses();
    }
  }, [fetchProviderStatuses, debouncedToken, presets.length]);

  // Refresh usage after streaming completes
  const streamingCount = useUIStore((s) => s.streamingConversations.size);
  useEffect(() => {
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

  // Sync Synthetic quota to uiStore
  useEffect(() => {
    setSyntheticQuota(syntheticStatus?.quota ?? null);
  }, [syntheticStatus, setSyntheticQuota]);

  // Sync preset metadata to stores in a single batch update
  const setActivePresetMeta = useUIStore((s) => s.setActivePresetMeta);
  const setModel = useSettingsStore((s) => s.setModel);
  useEffect(() => {
    if (!activePreset) return;
    setActivePresetMeta({
      isRemote: activePreset.remote === true,
      supportsVision: activePreset.vision === true,
      provider: activePreset.provider ?? null,
      pricing: activePreset.pricing ?? null,
      contextSize: activePreset.contextSize ?? null,
    });
    setModel(activePreset.id, activePreset.label);
  }, [activePreset, setActivePresetMeta, setModel]);

  /* ── Actions ───────────────────────────────────────────────── */

  const handleSwap = useCallback(
    async (presetId: string) => {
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
        console.warn("[ModelPanel] swap failed:", e);
        setSwapError(e instanceof Error ? e.message : "Swap failed — check server logs");
        setTimeout(() => setSwapError(null), 5000);
      } finally {
        useUIStore.getState().signalPresetChanged();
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

  // Load persisted latest speeds on mount
  useEffect(() => {
    apiFetch("/api/llama/speed-tests/latest")
      .then((res) => res.ok ? res.json() : {})
      .then((data) => setMeasuredSpeeds(data))
      .catch(() => {});
  }, []);

  const handleSpeedMeasured = useCallback((pid: string, tps: number) => {
    setMeasuredSpeeds((prev) => ({ ...prev, [pid]: tps }));
  }, []);

  // Auto-fill auth token on first load
  useEffect(() => {
    if (!autoFilledRef.current && config?.authToken && !authToken) {
      setAuthToken(config.authToken);
      autoFilledRef.current = true;
    }
  }, [config, authToken, setAuthToken]);

  const isRunning = llamaStatus === "running" || llamaStatus === "starting" || llamaStatus === "stopping";

  /* ── Render ────────────────────────────────────────────────── */

  if (presets.length === 0) {
    return (
      <div className={classes.root}>
        {fetchError ? (
          <div className={classes.fetchError}>
            <span>Failed to load models</span>
            <Button size="compact-xs" variant="subtle" onClick={fetchState}>Retry</Button>
          </div>
        ) : (
          <Loader size="xs" />
        )}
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
        const effectiveActiveId = activePresetId;
        const activeLocal = effectiveActiveId ? localPresets.find((p) => p.id === effectiveActiveId) : null;
        const inactivePresets = activeLocal ? localPresets.filter((p) => p.id !== effectiveActiveId) : localPresets;
        const showOthers = !localCollapsed || !activeLocal;

        const handleLocalSelect = (presetId: string) => {
          handleSwap(presetId);
          setLocalCollapsed(true);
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
                  <PresetCard
                    preset={activeLocal}
                    mode="local"
                    isActive
                    isLoading={swapping || llamaStatus === "starting" || llamaStatus === "stopping"}
                    disabled={swapping || llamaStatus === "stopping"}
                    llamaStatus={llamaStatus}
                    measuredSpeed={measuredSpeeds[activeLocal.id]}
                    onSelect={handleLocalSelect}
                  />
                  {resources && (
                    <ResourceBar
                      resources={resources}
                      llamaStatus={llamaStatus}
                      actionLoading={actionLoading}
                      isRunning={isRunning}
                      onAction={handleAction}
                      onSpeedTest={() => setSpeedModalOpen(true)}
                    />
                  )}
                </>
              )}

              {/* Inactive presets — animated collapse/expand */}
              {inactivePresets.length > 0 && (
                <div className={classes.inactiveGroup} data-open={showOthers || undefined}>
                  <div className={classes.inactiveGroupInner}>
                    {inactivePresets.map((p) => (
                      <div key={p.id}>
                        <PresetCard
                          preset={p}
                          mode="local"
                          isActive={false}
                          isLoading={p.id === activePresetId && (swapping || llamaStatus === "starting" || llamaStatus === "stopping")}
                          disabled={swapping || llamaStatus === "stopping"}
                          llamaStatus={llamaStatus}
                          measuredSpeed={measuredSpeeds[p.id]}
                          onSelect={handleLocalSelect}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {swapError && (
              <div className={classes.errorText}>{swapError}</div>
            )}

            {llamaStatus === "error" && (
              <CrashHistoryPanel
                crashHistory={crashHistory}
                llamaError={llamaError}
              />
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
          {providerGroups.map(({ provider, presets: groupPresets }) => (
            <ProviderGroup
              key={provider}
              provider={provider}
              presets={groupPresets}
              status={providerStatuses[provider]}
              usage={providerUsage[provider]}
              syntheticQuota={provider === "Synthetic" ? syntheticStatus?.quota ?? null : null}
              activePresetId={activePresetId}
              swapping={swapping}
              collapsed={collapsedProviders[provider] ?? false}
              onToggleCollapse={() => setCollapsedProviders((s) => ({ ...s, [provider]: !(s[provider] ?? false) }))}
              onSwap={handleSwap}
            />
          ))}
        </>
      )}
      {activePresetId && !activePreset?.remote && (
        <SpeedTestModal
          opened={speedModalOpen}
          onClose={() => setSpeedModalOpen(false)}
          presetId={activePresetId}
          presetLabel={activePreset?.label ?? activePresetId}
          isRunning={llamaStatus === "running"}
          onRestartNeeded={() => handleAction("restart")}
          onSpeedMeasured={handleSpeedMeasured}
        />
      )}
    </div>
  );
}
