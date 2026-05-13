/* Re-export from @bonobo/ui — all model preset types and utils now live in the library */

import type { ModelPreset as LibModelPreset } from "@bonobo/ui";

export {
  basename,
  extractTags,
  formatContext,
  extractSpeed,
  formatQuotaRenewal,
  chipLabel,
} from "@bonobo/ui";

export type {
  LlamaStatus,
  LlamaConfig,
  SyntheticStatusData,
  CrashRecord,
  PresetTag,
} from "@bonobo/ui";

/** Host-extended ModelPreset. Adds the two user-controlled preferences
 *  enriched by GET /api/llama/presets — keeping them out of @bonobo/ui keeps
 *  the library shape stable while the host owns the persistence. */
export type ModelPreset = LibModelPreset & {
  hidden?: boolean;
  isDefault?: boolean;
  /** Phase E1/E2 (2026-05-13): coder failure-mode overrides surfaced from
   *  the server. `qualityFlags` drives the ModelPicker badge. */
  forceXmlTools?: boolean;
  qualityFlags?: string[];
};

// Alias: library uses formatModelFileSize to avoid clash with formatFileSize
export { formatModelFileSize as formatFileSize } from "@bonobo/ui";
