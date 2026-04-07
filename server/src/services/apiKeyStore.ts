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

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { ALL_PRESETS, resolveApiKey } from "../config/modelPresets.js";
import { SERVER_DATA_DIR } from "../config/paths.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("providers");

// ---------------------------------------------------------------------------
// Provider registry
// ---------------------------------------------------------------------------

/** Known remote providers with their API key env var and health-check URL. */
export const PROVIDERS: Record<string, { apiKeyEnv: string; healthUrl: (baseUrl: string) => string }> = {
  Synthetic: {
    apiKeyEnv: "SYNTHETIC_API_KEY",
    healthUrl: (base) => `${base}/models`,
  },
  DeepInfra: {
    apiKeyEnv: "DEEPINFRA_API_KEY",
    healthUrl: (base) => `${base}/models`,
  },
};

// ---------------------------------------------------------------------------
// API key persistence — survives server restarts
// ---------------------------------------------------------------------------

const KEYS_PATH = join(SERVER_DATA_DIR, "api-keys.json");

/** Load saved API keys from disk and inject into process.env. */
export function loadSavedApiKeys(): void {
  try {
    if (!existsSync(KEYS_PATH)) return;
    const raw = readFileSync(KEYS_PATH, "utf-8");
    const saved = JSON.parse(raw) as Record<string, string>;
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
    if (!existsSync(SERVER_DATA_DIR)) {
      mkdirSync(SERVER_DATA_DIR, { recursive: true });
    }
    let saved: Record<string, string> = {};
    if (existsSync(KEYS_PATH)) {
      try {
        saved = JSON.parse(readFileSync(KEYS_PATH, "utf-8"));
      } catch { /* start fresh */ }
    }
    saved[envVar] = key;
    const tmpPath = KEYS_PATH + ".tmp";
    writeFileSync(tmpPath, JSON.stringify(saved, null, 2), "utf-8");
    renameSync(tmpPath, KEYS_PATH);
  } catch (err) {
    log.warn(`Failed to save API key: ${err}`);
  }
}

// Load saved keys on module init (server startup)
loadSavedApiKeys();

// ---------------------------------------------------------------------------
// Provider config resolution
// ---------------------------------------------------------------------------

/** Find first preset for a provider to derive baseUrl + key. */
export function getProviderConfig(provider: string): { baseUrl: string; apiKey: string } | null {
  const meta = PROVIDERS[provider];
  if (!meta) return null;
  const preset = ALL_PRESETS.find((p) => p.remote && p.apiKeyEnv === meta.apiKeyEnv);
  if (!preset?.baseUrl) return null;
  const apiKey = resolveApiKey(preset);
  if (!apiKey) return null;
  return { baseUrl: preset.baseUrl, apiKey };
}
