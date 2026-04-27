import { useState, useEffect, useCallback, useRef } from "react";
import { useDebouncedValue } from "@bonobo/ui";
import { FEEDBACK_RESET_MS } from "../config/timing";
import { useVram } from "./useVram";
import { apiFetch, fetchJson } from "../services/api";
import { useSettingsStore } from "../stores/settingsStore.js";
import { useUIStore } from "../stores/uiStore.js";
import { useLlamaActions } from "./useLlamaActions";
import type { ModelPreset, LlamaConfig, SyntheticStatusData, CrashRecord } from "../components/settings/models/modelPanelTypes";
import type { ProviderStatus } from "../components/settings/models/ProviderGroup.js";

export function useModelPanelState() {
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
  const debouncedToken = useDebouncedValue(authToken, 500);
  const setAuthToken = useSettingsStore((s) => s.setAuthToken);

  // Llama status from global store (SSE subscription runs in AppLayout)
  const llamaStatus = useUIStore((s) => s.llamaStatus);
  const llamaError = useUIStore((s) => s.llamaError);
  const presetSynced = useUIStore((s) => s.presetSynced);

  const activePreset = presets.find((p) => p.id === activePresetId);

  /* ── Data fetching ─────────────────────────────────────────── */

  const fetchState = useCallback(async () => {
    try {
      const [configData, presetsData] = await Promise.all([
        fetchJson<LlamaConfig>("/api/llama/config"),
        fetchJson<ModelPreset[]>("/api/llama/presets"),
      ]);
      if (configData) {
        setConfig(configData);
        setActivePresetId(configData.activePresetId);
      }
      if (presetsData) {
        setPresets(presetsData);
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
    fetchJson<{ crashHistory?: CrashRecord[] }>("/api/llama/status")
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
            const data = await fetchJson<SyntheticStatusData>("/api/synthetic/status");
            if (data) {
              results[provider] = data;
              setSyntheticStatus(data);
            } else {
              results[provider] = { connected: false, error: "Unreachable" };
            }
          } else {
            const data = await fetchJson<ProviderStatus>(`/api/synthetic/provider-status/${encodeURIComponent(provider)}`);
            if (data) {
              results[provider] = data;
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
          const data = await fetchJson<{ spent: number; budget: number; inputTokens: number; outputTokens: number }>(`/api/synthetic/usage/${encodeURIComponent(provider)}`);
          if (data) usageResults[provider] = data;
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
        fetchJson<{ spent: number; budget: number; inputTokens: number; outputTokens: number }>(`/api/synthetic/usage/${encodeURIComponent(provider)}`)
          .then((data) => {
            if (data) setProviderUsage((s) => ({ ...s, [provider]: data }));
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
      avatarAuthor: activePreset.avatarAuthor ?? null,
      modelPath: activePreset.modelPath ?? null,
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
        const data = await fetchJson<LlamaConfig>("/api/llama/config");
        if (data) {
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
    fetchJson<Record<string, number>>("/api/llama/speed-tests/latest")
      .then((data) => setMeasuredSpeeds(data ?? {}))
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

  return {
    // Preset state
    presets,
    activePresetId,
    activePreset,
    swapping,
    swapError,
    localCollapsed,
    setLocalCollapsed,
    resources,

    // Inference config
    config,
    tokenCopied,

    // Per-provider
    providerStatuses,
    collapsedProviders,
    setCollapsedProviders,
    providerUsage,

    // Speed test
    speedModalOpen,
    setSpeedModalOpen,
    measuredSpeeds,

    // Synthetic quota
    syntheticStatus,

    // Crash history
    crashHistory,

    // Fetch error
    fetchError,
    fetchState,

    // Llama status
    llamaStatus,
    llamaError,
    isRunning,
    authToken,

    // Actions
    handleSwap,
    handleAction,
    actionLoading,
    handleCopyToken,
    handleSpeedMeasured,
  };
}
