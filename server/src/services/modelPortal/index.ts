/**
 * Models portal public surface — barrel re-exports for backward compatibility.
 *
 * Pre-refactor everything lived in `services/modelPortal.ts`; consumers
 * imported from `"../services/modelPortal.js"`. The directory `index.ts`
 * pattern preserves that exact import path while internally the code is
 * split into focused modules under `services/modelPortal/`:
 *
 *   events.ts            singleton EventEmitter
 *   filenames.ts         pure filename + URL helpers (HFFileError, sanitizers)
 *   gguf.ts              GGUF inspection + VRAM classifier
 *   presets.ts           hf-presets.json read/write + presetIdFor
 *   download.ts          download bundles + finalize + computeFileSha256
 *   updates.ts           checkForUpdates + computeUpdate + cache
 *   inventory.ts         listInstalled + deleteInstalled + reconcileModels
 *   migration.ts         one-shot bare-path → subdir migration
 *   hf/client.ts         hfFetch + auth + parseIngressOrThrow + cache utils
 *   hf/failureCounter.ts per-repo failure throttle
 *   hf/search.ts         searchModels
 *   hf/repo.ts           getRepoInfo + getRepoTree + resolveFile
 *   hf/avatar.ts         getAuthorAvatar (own avatarCache w/ proper size cap)
 *   hf/token.ts          validateToken
 *
 * Consumers should import named exports from `"../services/modelPortal.js"`
 * exactly as before. Internal cross-module imports inside `modelPortal/`
 * may use the focused modules directly.
 */

// Singleton EventEmitter for SSE progress + lifecycle events.
export { modelPortalEvents } from "./events.js";

// Filename, repoId, URL guards
export {
  quantFromFilename,
  detectSplitParts,
  detectMmprojSibling,
  HFFileError,
  sanitizeRfilename,
  repoIdToSlug,
  validateRev,
  encodeRepoId,
} from "./filenames.js";

// GGUF inspection
export {
  parseGgufLocal,
  inspectGgufHints,
  inspectGgufRemote,
  extractHFRepoHints,
} from "./gguf.js";

// VRAM-fit classifier (independent of GGUF parsing — own module)
export { vramFitClassifier } from "./vramFit.js";

// HF Hub client surface
export {
  HFAuthError,
  getHfToken,
} from "./hf/client.js";
export {
  searchModels,
  type SearchSort,
  type SearchOptions,
} from "./hf/search.js";
export {
  getRepoInfo,
  getRepoTree,
  resolveFile,
  type RepoInfo,
  type TreeEntry,
  type ResolvedFile,
} from "./hf/repo.js";
export {
  getAuthorAvatar,
  type AuthorAvatarResult,
} from "./hf/avatar.js";
export { getRepoReadme } from "./hf/readme.js";
export {
  validateToken,
  type WhoamiResult,
} from "./hf/token.js";

// Failure-counter (test seam + classification helpers)
export {
  classifyHFError,
  noteHFFailure,
  noteHFSuccess,
  _resetHFFailureCounterForTests,
  type HFErrorClass,
} from "./hf/failureCounter.js";

// Preset storage
export {
  presetIdFor,
  removeHFPresetById,
  upsertHFPreset,
} from "./presets.js";

// Download orchestration
//
// Phase 10 / Task 10 retired the in-memory `Bundle` abstraction; HF model
// downloads now flow through the DownloadCoordinator's group machinery.
// Lifecycle/lookup APIs (pause/resume/cancel/getGroup/findGroupByMember)
// live on `downloadCoordinator`. Routes import them from
// `services/downloadCoordinator/index.js` directly.
export {
  startModelDownload,
  computeFileSha256,
  type StartModelDownloadInput,
  type StartModelDownloadResult,
} from "./download.js";

// Update checker
export {
  checkForUpdates,
  getCachedUpdates,
  computeUpdate,
  _resetUpdateCheckStateForTests,
  type LatestFileStatus,
} from "./updates.js";

// Installed inventory + reconcile
export {
  listInstalled,
  deleteInstalled,
  reconcileModels,
  localRepoIdFor,
  __setModelsDirForTest,
  type ScanResult,
} from "./inventory.js";

// hf-presets.json path override seam (used by reconcile, finalize, migrate
// tests interchangeably).
export { __setHFPresetsPathForTest } from "./presets.js";

// Migration
export {
  migrateModelsToSubdirs,
  __setSentinelPathForTest,
  _resetMigrationStateForTests,
  type MigrationResult,
} from "./migration.js";
