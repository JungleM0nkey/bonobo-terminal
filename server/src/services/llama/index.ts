/**
 * Public API for the llama service.
 *
 * Consumers outside `services/llama/` should import from this barrel rather
 * than reaching into `process/`, `updater/`, etc. — that way internal moves
 * don't ripple across the codebase. Tests still deep-import to access
 * non-public symbols.
 */

// ----- Process lifecycle -----
export { llamaManager } from "./process/llamaManager.js";
export type {
  CrashRecord, LlamaStatus, LlamaConfig, LlamaStatusPayload,
} from "./process/llamaManager.js";

// ----- Updater -----
export { ikLlamaUpdater, GITHUB_REPO } from "./updater/ikLlamaUpdater.js";
export type {
  VersionInfo, VersionMetadata, UpdateCheckResult, InstalledBuild, InstallProgress,
} from "./updater/ikLlamaUpdater.js";
export {
  detectVariant, detectAvxLevel, parseVariantString,
  parseRelease, matchAsset, detectSourceBuild,
} from "./updater/ikLlamaUpdater.js";
export type {
  BinaryVariant, AssetInfo, SourceBuildInfo,
} from "./updater/ikLlamaUpdater.js";

// ----- LLM HTTP client -----
export { LLM_BASE_URL, LLMError, streamChatCompletion } from "./client/llmService.js";

// ----- Auto-tuning -----
export { runAutoTune, AutoTuneError } from "./tuning/autoTuneService.js";
export { insertAutoTuneSession, getAutoTuneSessions } from "./tuning/autoTuneDb.js";
