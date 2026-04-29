/**
 * Backward-compat re-export of downloadCoordinator.
 * Kept so existing `import { downloadManager } from "../downloadManager.js"`
 * sites continue to work while the migration lands phase-by-phase.
 * New code should import from "../downloadCoordinator/index.js".
 */
export {
  downloadCoordinator as downloadManager,
} from "./downloadCoordinator/index.js";
export type {
  DownloadEntry,
  DownloadStatus,
  StartDownloadOptions,
} from "./downloadCoordinator/types.js";
