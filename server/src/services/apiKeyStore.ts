/**
 * API Key Store — persistence and provider resolution for remote API keys.
 *
 * Handles loading saved API keys from disk on startup, persisting new keys
 * via atomic write (tmp + rename), and resolving provider configs by
 * matching presets to known providers.
 *
 * Keys saved to disk only fill in gaps — non-empty .env values always
 * take precedence.
 */

import { join } from "node:path";
import { getAllPresetsIncludingHF, resolveApiKey } from "../config/modelPresets.js";
import { SERVER_DATA_DIR } from "../config/paths.js";
import { createLogger } from "../utils/logger.js";
import { loadJson, saveJson } from "../utils/jsonFileStore.js";

const log = createLogger("providers");

// ---------------------------------------------------------------------------
// Provider registry
// ---------------------------------------------------------------------------

/** Shape of a provider connectivity probe. Each provider defines its own,
 *  since not every OpenAI-ish API exposes a cheap GET endpoint. */
export interface ProviderProbe {
  method: "GET" | "POST";
  url: string;
  body?: string;
  /** Non-2xx statuses that still indicate "reachable + authenticated". */
  okStatuses?: number[];
  /** Override auth scheme. Defaults to `Authorization: Bearer <key>`.
   *  Anthropic uses `x-api-key` + `anthropic-version`; other providers
   *  that don't speak the OAuth Bearer convention can declare their own
   *  header pair here. The key value is plugged in by the probe runner. */
  authHeaders?: (apiKey: string) => Record<string, string>;
}

/** Known remote providers with their API key env var and connectivity probe. */
export const PROVIDERS: Record<string, { apiKeyEnv: string; probe: (baseUrl: string) => ProviderProbe }> = {
  Synthetic: {
    apiKeyEnv: "SYNTHETIC_API_KEY",
    probe: (base) => ({ method: "GET", url: `${base}/models` }),
  },
  DeepInfra: {
    apiKeyEnv: "DEEPINFRA_API_KEY",
    probe: (base) => ({ method: "GET", url: `${base}/models` }),
  },
  MiniMax: {
    apiKeyEnv: "MINIMAX_API_KEY",
    // MiniMax has no GET /models endpoint. Probe POST /chat/completions with
    // an empty body: auth fires before body validation, so 401 = bad key and
    // 400 = reachable + authenticated (empty payload rejected post-auth).
    // No tokens are consumed — the request never reaches inference.
    probe: (base) => ({
      method: "POST",
      url: `${base}/chat/completions`,
      body: "{}",
      okStatuses: [400],
    }),
  },
  Anthropic: {
    apiKeyEnv: "ANTHROPIC_API_KEY",
    // Anthropic has no documented public catalog endpoint. `/v1/models`
    // returns 404 for valid keys (no listing surface) and 401 for bad
    // keys, so the 404 doubles as the success signal — costs zero tokens.
    probe: (base) => ({
      method: "GET",
      url: `${base}/models`,
      okStatuses: [404],
      authHeaders: (apiKey) => ({
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      }),
    }),
  },
};

// ---------------------------------------------------------------------------
// API key persistence — survives server restarts
// ---------------------------------------------------------------------------

const KEYS_PATH = join(SERVER_DATA_DIR, "api-keys.json");

/** Load saved API keys from disk and inject into process.env. */
export function loadSavedApiKeys(): void {
  try {
    const saved = loadJson<Record<string, string>>(KEYS_PATH, {});
    for (const [envVar, key] of Object.entries(saved)) {
      // Only set if env var is unset or empty (non-empty .env values take precedence)
      if (!process.env[envVar]?.trim()) {
        process.env[envVar] = key;
        log.info(`Loaded saved API key for ${envVar}`);
      }
    }
  } catch (err) {
    log.warn(`Failed to load saved API keys: ${err}`);
  }
}

/** Persist an API key to disk. */
export function saveApiKey(envVar: string, key: string): void {
  try {
    const saved = loadJson<Record<string, string>>(KEYS_PATH, {});
    saved[envVar] = key;
    saveJson(KEYS_PATH, saved, { mode: 0o600 });
  } catch (err) {
    log.warn(`Failed to save API key: ${err}`);
  }
}

/** Persist all API keys to disk (full replacement merged with existing). */
export function saveAll(keys: Record<string, string>): void {
  try {
    const saved = loadJson<Record<string, string>>(KEYS_PATH, {});
    const merged = { ...saved, ...keys };
    saveJson(KEYS_PATH, merged, { mode: 0o600 });
  } catch (err) {
    log.warn(`Failed to save API keys: ${err}`);
  }
}

// Load saved keys on module init (server startup)
loadSavedApiKeys();

// ---------------------------------------------------------------------------
// Provider config resolution
// ---------------------------------------------------------------------------

/** Find first preset for a provider to derive baseUrl + key.
 *
 *  Searches the full preset list (`getAllPresetsIncludingHF`) rather than the
 *  static `ALL_PRESETS` because remote provider presets (DeepInfra, MiniMax,
 *  …) now live in the `remote_models` SQLite store and are surfaced via
 *  `getEnabledRemotePresets()`. Looking only at `ALL_PRESETS` silently
 *  returned null for every dynamically-registered provider, causing
 *  `/api/synthetic/provider-status/:provider` to report `needsKey: true`
 *  even when the API key was set. */
export function getProviderConfig(provider: string): { baseUrl: string; apiKey: string } | null {
  const meta = PROVIDERS[provider];
  if (!meta) return null;
  const preset = getAllPresetsIncludingHF().find(
    (p) => p.remote && p.apiKeyEnv === meta.apiKeyEnv,
  );
  if (!preset?.baseUrl) return null;
  const apiKey = resolveApiKey(preset);
  if (!apiKey) return null;
  return { baseUrl: preset.baseUrl, apiKey };
}
