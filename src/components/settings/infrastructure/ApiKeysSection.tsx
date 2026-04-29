import { useState, useEffect, useCallback, useRef } from "react";
import { PasswordInput, Loader, useDebouncedValue } from "@bonobo/ui";
import { apiFetch } from "../../../services/api";
import { useModelsStore } from "../../../stores/modelsStore.js";
import classes from "./ApiKeysSection.module.css";

interface ProviderStatus {
  connected: boolean;
  error?: string;
  needsKey?: boolean;
}

interface ProviderEntry {
  name: string;
  status: ProviderStatus | null;
}

const INPUT_STYLES = {
  input: { fontFamily: "var(--font-mono)", fontSize: "10px", borderRadius: 0 },
} as const;

export function ApiKeysSection() {
  const [providers, setProviders] = useState<ProviderEntry[]>([]);
  const [apiKeyInputs, setApiKeyInputs] = useState<Record<string, string>>({});
  const [apiKeySaving, setApiKeySaving] = useState<Record<string, boolean>>({});
  const debouncedApiKeys = useDebouncedValue(apiKeyInputs, 800);
  const savedKeysRef = useRef<Record<string, string>>({});

  // Discover providers from remote presets + fetch statuses. Presets come
  // from `modelsStore` (loaded by AppLayout); subscribing means this re-runs
  // when a remote preset is added/removed (auto-registration, deletion).
  const presets = useModelsStore((s) => s.localPresets);
  useEffect(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const p of presets) {
      if (p.remote && p.provider && !seen.has(p.provider)) {
        seen.add(p.provider);
        names.push(p.provider);
      }
    }
    if (names.length === 0) {
      setProviders([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const entries: ProviderEntry[] = await Promise.all(
        names.map(async (name) => {
          try {
            const endpoint = name === "Synthetic"
              ? "/api/synthetic/status"
              : `/api/synthetic/provider-status/${encodeURIComponent(name)}`;
            const r = await apiFetch(endpoint);
            if (r.ok) return { name, status: await r.json() };
          } catch { /* ignore */ }
          return { name, status: null };
        }),
      );
      if (!cancelled) setProviders(entries);
    })();
    return () => { cancelled = true; };
  }, [presets]);

  // Auto-save API keys after debounce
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
            setProviders((prev) =>
              prev.map((p) =>
                p.name === provider
                  ? { ...p, status: { connected: data.connected, error: data.error } }
                  : p,
              ),
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          setApiKeySaving((s) => ({ ...s, [provider]: false }));
        });
    }
  }, [debouncedApiKeys]);

  const handleChange = useCallback((provider: string, value: string) => {
    setApiKeyInputs((s) => ({ ...s, [provider]: value }));
  }, []);

  if (providers.length === 0) return null;

  return (
    <div className={classes.root}>
      {providers.map(({ name, status }) => {
        const isConnected = status?.connected === true;
        const showError = status && !isConnected && status.error && !status.needsKey;
        return (
          <div key={name} className={classes.row}>
            <div className={classes.rowHeader}>
              <span
                className={classes.statusDot}
                data-status={isConnected ? "connected" : "offline"}
              />
              <span className={classes.providerName}>{name}</span>
              {apiKeySaving[name] && <Loader size={10} />}
            </div>
            <PasswordInput
              placeholder={isConnected ? "Key set (paste to replace)" : `${name} API key`}
              value={apiKeyInputs[name] ?? ""}
              onChange={(e) => handleChange(name, e.currentTarget.value)}
              size="xs"
              styles={INPUT_STYLES}
            />
            {showError && <div className={classes.errorText}>{status.error}</div>}
          </div>
        );
      })}
    </div>
  );
}
