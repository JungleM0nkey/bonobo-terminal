/**
 * Egress schemas for lightweight system/status endpoints that don't
 * belong to the modelPortal surface.
 *
 * Routes covered:
 *   GET /api/system/vram      → ResourceStatsSchema
 *   GET /api/system/services  → ServiceHealthSchema
 *   GET /api/screenshots      → ScreenshotEntrySchema / ScreenshotListSchema
 *   DELETE /api/screenshots   → DeleteAllScreenshotsSchema
 *   GET /api/vpn-gateway/proxy → VpnProxyConfigSchema
 *   GET /api/downloads         → DownloadListSchema
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// GET /api/system/vram
// ---------------------------------------------------------------------------

export const ResourceStatsSchema = z.object({
  usedMB: z.number().nullable(),
  totalMB: z.number().nullable(),
  ramUsedMB: z.number().nullable(),
  ramTotalMB: z.number().nullable(),
  modelVramMB: z.number().nullable(),
  modelRamMB: z.number().nullable(),
});
export type ResourceStats = z.infer<typeof ResourceStatsSchema>;

// ---------------------------------------------------------------------------
// GET /api/system/services
// ---------------------------------------------------------------------------

/**
 * Sticky snapshot of the last DownloadCoordinator persist-adapter failure.
 * Mirrors `PersistErrorSnapshot` in
 * `server/src/services/downloadCoordinator/lifecycle.ts` — keep in sync.
 */
export const PersistErrorSnapshotSchema = z.object({
  message: z.string(),
  at: z.number(),
  count: z.number(),
});
export type PersistErrorSnapshot = z.infer<typeof PersistErrorSnapshotSchema>;

export const ServiceHealthSchema = z.object({
  embedding: z.boolean(),
  summarizer: z.boolean(),
  downloads: z
    .object({
      lastPersistError: PersistErrorSnapshotSchema.nullable(),
    })
    .optional(),
});
export type ServiceHealth = z.infer<typeof ServiceHealthSchema>;

// ---------------------------------------------------------------------------
// GET /api/screenshots  |  POST /api/screenshots
// ---------------------------------------------------------------------------

export const ScreenshotEntrySchema = z.object({
  id: z.string(),
  filename: z.string(),
  path: z.string(),
  size: z.number(),
  createdAt: z.number(),
});
export type ScreenshotEntry = z.infer<typeof ScreenshotEntrySchema>;

export const ScreenshotListSchema = z.array(ScreenshotEntrySchema);

// ---------------------------------------------------------------------------
// DELETE /api/screenshots (bulk)
// ---------------------------------------------------------------------------

export const DeleteAllScreenshotsSchema = z.object({
  deleted: z.number(),
});
export type DeleteAllScreenshots = z.infer<typeof DeleteAllScreenshotsSchema>;

// ---------------------------------------------------------------------------
// GET /api/vpn-gateway/proxy
// ---------------------------------------------------------------------------

const ProxyRegionSchema = z.object({
  id: z.string(),
  label: z.string(),
  url: z.string(),
});

export const VpnProxyConfigSchema = z.object({
  proxyUrl: z.string().nullable(),
  regions: z.array(ProxyRegionSchema),
});
export type VpnProxyConfig = z.infer<typeof VpnProxyConfigSchema>;

// ---------------------------------------------------------------------------
// GET /api/downloads — raw server entries (before frontend mapEntry transform)
// ---------------------------------------------------------------------------

const DownloadStatusValues = ["queued", "downloading", "paused", "complete", "error"] as const;

export const DownloadEntrySchema = z.object({
  id: z.string(),
  url: z.string(),
  filename: z.string(),
  destPath: z.string().optional(),
  status: z.enum(DownloadStatusValues),
  downloaded: z.number(),
  total: z.number(),
  speed: z.number(),
  percent: z.number(),
  error: z.string().optional(),
});
export type DownloadEntry = z.infer<typeof DownloadEntrySchema>;

export const DownloadListSchema = z.array(DownloadEntrySchema);
