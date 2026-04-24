/**
 * @deprecated — kept as a re-export shim for existing consumers.
 *
 * The canonical source of truth for every modelPortal shape is now
 * `@bonobo/shared-schemas`. This file is preserved so existing
 * `import type { … } from "../types/modelPortal.js"` call sites keep
 * resolving during the migration. New code should import directly from
 * `@bonobo/shared-schemas`.
 *
 * Roadmap reference:
 *   docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md
 *   (Cluster C — "Remove frontend type drift")
 */

export type {
  DownloadProgress,
  GGUFMetadata,
  HFPreset,
  HFSearchResult,
  InstalledModel,
  TokenHint,
  UpdateStatus,
} from "@bonobo/shared-schemas";
