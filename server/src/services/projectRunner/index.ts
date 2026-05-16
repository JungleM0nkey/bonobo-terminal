/**
 * projectRunner — public barrel.
 *
 * Exports the full type/function surface plus two process-lifetime singletons
 * (getRunnerStore, getRunnerRegistry) and a shutdown registration helper.
 *
 * Usage from server/src/index.ts (deferred until that WIP is finalised):
 *
 *   import { registerProjectRunnerShutdown } from "./services/projectRunner/index.js";
 *   registerProjectRunnerShutdown();
 */

import { join } from "path";
import { createRunnerStore, type RunnerStore } from "./runnerStore.js";
import { createRunnerRegistry, type RunnerRegistry } from "./runnerRegistry.js";

// Re-exports — public surface --------------------------------------------------
export { createRunnerStore } from "./runnerStore.js";
export type { RunConfig, RunnerStore } from "./runnerStore.js";
export { createRunnerRegistry } from "./runnerRegistry.js";
export type { RunnerRegistry, RunnerHandle, RunnerStatus } from "./runnerRegistry.js";
export { startRunner, stopRunner, restartRunner, SandboxUnavailableError } from "./runnerSpawner.js";
export { createExitCodeScanner } from "./exitCodeScanner.js";
export type { Suggestion } from "./exitCodeScanner.js";
export { detectRunConfigs } from "./detectRunConfig.js";
export type { SuggestedRunConfig } from "./detectRunConfig.js";
export { proxyPreviewHttp, proxyPreviewWs } from "./previewProxy.js";
export { validatePreviewToken, sealCookieHeader } from "./previewToken.js";

// Singletons -------------------------------------------------------------------
const DATA_DIR = process.env.BONOBO_DATA_DIR ?? "./data";
const MAX_CONCURRENT = Number(process.env.BONOBO_MAX_RUNNERS ?? 8);

let _store: RunnerStore | null = null;
let _registry: RunnerRegistry | null = null;

export function getRunnerStore(): RunnerStore {
  if (!_store) _store = createRunnerStore(join(DATA_DIR, "runners.db"));
  return _store;
}

export function getRunnerRegistry(): RunnerRegistry {
  if (!_registry) _registry = createRunnerRegistry({ maxConcurrent: MAX_CONCURRENT });
  return _registry;
}

// Shutdown registration --------------------------------------------------------
let _shutdownRegistered = false;

/**
 * Registers SIGTERM/SIGINT handlers that drain the runner registry on shutdown.
 * Idempotent — calling multiple times only registers once.
 *
 * Call this from `server/src/index.ts` after the registry is first used:
 *
 *   import { registerProjectRunnerShutdown } from "./services/projectRunner/index.js";
 *   registerProjectRunnerShutdown();
 */
export function registerProjectRunnerShutdown(): void {
  if (_shutdownRegistered) return;
  _shutdownRegistered = true;
  const handler = () => { void getRunnerRegistry().shutdownAll(); };
  process.on("SIGTERM", handler);
  process.on("SIGINT", handler);
}
