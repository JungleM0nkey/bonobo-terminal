// ---------------------------------------------------------------------------
// modelPortal — frontend client for the backend's HF / model-portal routes.
//
// Public surface is grouped by domain across sibling files; this barrel is
// the canonical import path. Consumers should import from
// `services/modelPortal` (or, transitionally, `services/modelPortalApi.js`
// which re-exports this barrel).
// ---------------------------------------------------------------------------

// Errors
export { PortalError, type PortalErrorKind } from "./errors.js";

// Shared types
export type { PortalResult } from "./http.js";

// Endpoint groups
export { apiSearch, type SearchParams } from "./search.js";
export { apiGetRepo, apiGetRepoReadme, apiGetRepoTree, apiGetAuthor } from "./repo.js";
export { apiInspect } from "./inspect.js";
export {
  apiStartDownload,
  apiPauseDownload,
  apiResumeDownload,
  apiCancelDownload,
  type StartDownloadInput,
} from "./downloads.js";
export { apiStreamProgress, type ProgressCallbacks } from "./progress.js";
export { apiListInstalled, apiDeleteInstalled, apiScanDir } from "./installed.js";
export { apiGetUpdates, apiCheckUpdates } from "./updates.js";
export { apiTokenStatus, apiSetToken, apiDeleteToken } from "./token.js";

// Re-export schema-derived types so existing consumers keep their import
// surface intact while the single source of truth lives in
// @bonobo/shared-schemas.
export type {
  AuthorAvatar,
  DownloadProgress,
  HFSearchResult,
  InstalledModel,
  RepoDetail,
  RepoReadme,
  RepoTreeFile,
  InspectResponse,
  StartDownloadResponse,
  TokenHint,
  TokenStatus,
  UpdateStatus,
} from "@bonobo/shared-schemas";
