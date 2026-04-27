import { useEffect, useState } from "react";
import { fetchJson } from "../services/api.js";
import type { ModelPreset } from "../components/settings/models/modelPanelTypes.js";
import { useUIStore } from "../stores/uiStore.js";

/**
 * Lightweight `/api/llama/presets` fetch for surfaces that need the preset
 * list but don't want `useModelPanelState`'s heavyweight surface (provider
 * status fetches, swap/auth-token plumbing, etc.).
 *
 * Re-fetches when `presetChangedSeq` increments — the same counter
 * `useModelPanelState.handleSwap` bumps after a successful swap — so a
 * download-induced auto-registration shows up here within one tick of the
 * Models tab calling `loadInstalled` (which the SSE-complete handler also
 * triggers).
 */
export function useLocalPresets(): {
  presets: ModelPreset[];
  loading: boolean;
  error: string | null;
} {
  const [presets, setPresets] = useState<ModelPreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const presetChangedSeq = useUIStore((s) => s.presetChangedSeq);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchJson<ModelPreset[]>("/api/llama/presets")
      .then((data) => {
        if (cancelled) return;
        setPresets(data ?? []);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [presetChangedSeq]);

  return { presets, loading, error };
}
