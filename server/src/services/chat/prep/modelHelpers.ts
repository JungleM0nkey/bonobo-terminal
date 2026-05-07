/**
 * prep/modelHelpers.ts
 *
 * Helpers for model/preset resolution and readiness:
 *   - waitForModelReady()   — wait for llamaManager to reach "running"
 *   - ensureModelReady()    — gate request if local model not available
 *   - getActivePreset()     — resolve active preset with overrides
 *   - useNativeToolCalling() — native tool calling capability check
 *   - resolveRemoteConfig() — extract baseUrl + auth from remote preset
 */

import { llamaManager } from "../../llama/index.js";
import { findPreset, resolveApiKey, isNativeToolCalling } from "../../../config/modelPresets.js";
import { resolvePreset } from "../../../config/presetOverrides.js";
import { createLogger } from "../../../utils/logger.js";
import type { ModelPreset } from "../../../config/modelPresets.js";
import { SWAP_WAIT_TIMEOUT_MS } from "./types.js";

const log = createLogger("orchestrator");

/**
 * Wait for llamaManager to enter "running" state.
 * Resolves true if running, false if timed out or entered error/stopped.
 */
export function waitForModelReady(timeoutMs: number): Promise<boolean> {
  if (llamaManager.status === "running") return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      llamaManager.off("status", handler);
      resolve(false);
    }, timeoutMs);

    const handler = (payload: { status: string }) => {
      if (payload.status === "running") {
        clearTimeout(timer);
        llamaManager.off("status", handler);
        resolve(true);
      } else if (payload.status === "stopped") {
        clearTimeout(timer);
        llamaManager.off("status", handler);
        resolve(false);
      } else if (payload.status === "error" && !llamaManager.autoRestartPending) {
        // Only give up on error if no auto-restart is coming
        clearTimeout(timer);
        llamaManager.off("status", handler);
        resolve(false);
      }
      // "starting" / "stopping" / "error" with pending restart -> keep waiting
    };
    llamaManager.on("status", handler);
  });
}

/**
 * Gate: ensure the local model is ready before proceeding.
 * Returns `{ ok: true }` when the model is running, or `{ ok: false, error }`
 * with a user-facing message when the request should be rejected.
 *
 * Skipped entirely for remote presets (remoteConfig != null).
 */
export async function ensureModelReady(): Promise<{ ok: true } | { ok: false; error: string }> {
  const status = llamaManager.status;
  if (status === "stopped") {
    return { ok: false, error: "Model is stopped. Start it from Settings or switch to a remote preset." };
  }
  if (status === "stopping") {
    log.info("Model is stopping (likely swapping) — queuing request (up to 30s)");
    const ready = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
    if (!ready) {
      return { ok: false, error: "Model shut down and did not restart. Try starting it from Settings." };
    }
  }
  if (status === "starting") {
    log.info("Model is starting — queuing request (up to 30s)");
    const ready = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
    if (!ready) {
      const finalStatus = llamaManager.status;
      const errDetail = finalStatus === "error" ? (llamaManager.error ?? "unknown") : finalStatus;
      return { ok: false, error: `Model did not become ready in time (${errDetail}). Try again or switch presets.` };
    }
    // Model is now running — fall through to continue normally
  }
  if (status === "error") {
    // If auto-restart is pending, wait for it instead of rejecting immediately
    if (llamaManager.autoRestartPending) {
      log.info("Model crashed but auto-restart pending — waiting up to 30s");
      const ready = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
      if (!ready) {
        const errDetail = llamaManager.error ?? "unknown error";
        return { ok: false, error: `Model crashed and auto-restart failed: ${errDetail}. Try restarting from Settings.` };
      }
      // Model recovered — fall through to continue normally
    } else {
      const errDetail = llamaManager.error ?? "unknown error";
      return { ok: false, error: `Model is in error state: ${errDetail}. Try restarting from Settings.` };
    }
  }
  return { ok: true };
}

/** Get the active model preset with overrides applied (or null). */
export function getActivePreset(): ModelPreset | null {
  const config = llamaManager.getConfig();
  if (!config.activePresetId) return null;
  return resolvePreset(config.activePresetId) ?? findPreset(config.activePresetId) ?? null;
}

/**
 * Whether the preset uses native tool calling.
 * Remote presets always support native tool calling.
 */
export async function useNativeToolCalling(
  preset?: ModelPreset | null,
): Promise<boolean> {
  if (preset?.remote) return true;
  if (!isNativeToolCalling(preset!)) return false;
  if (preset?.forceNativeToolCalling) return true;
  return llamaManager.supportsNativeTools();
}

/**
 * Resolve remote provider config from a preset.
 * Returns baseUrl + authHeader for remote presets, or undefined for local.
 */
export function resolveRemoteConfig(
  preset?: ModelPreset | null,
): { baseUrl: string; authHeader: string; modelId: string } | undefined {
  if (!preset?.remote || !preset.baseUrl) return undefined;
  const apiKey = resolveApiKey(preset);
  if (!apiKey) {
    throw new Error(
      `Remote model "${preset.id}" requires env var ${preset.apiKeyEnv} to be set`,
    );
  }
  return {
    baseUrl: preset.baseUrl,
    authHeader: `Bearer ${apiKey}`,
    modelId: preset.remoteModelId ?? preset.id,
  };
}
