/**
 * Egress schemas for `/api/llama/*` routes.
 *
 * Validates the body shape returned by `GET /api/llama/presets` (and any
 * future llama-server routes that emit presets). The schema is a projection
 * of the server's `ModelPreset` interface (server/src/config/modelPresets.ts);
 * extra fields the server adds in the future will be allowed through via
 * Zod's default strip-extra behavior, but the frontend only sees the fields
 * declared here.
 *
 * Server source: server/src/config/modelPresets.ts:ModelPreset
 * Server route:  server/src/routes/llama.ts GET /llama/presets
 * Frontend type augmentation: src/types/bonoboUi.d.ts (avatarAuthor)
 */

import { z } from "zod";

export const ModelPresetPricingSchema = z.object({
  inputPerMillion: z.number(),
  outputPerMillion: z.number(),
});
export type ModelPresetPricing = z.infer<typeof ModelPresetPricingSchema>;

/**
 * Full preset shape as emitted by `GET /api/llama/presets`. Mirrors the
 * server-side `ModelPreset` interface.
 *
 * Most fields are optional because the server's $base inheritance + per-preset
 * overrides produce union shapes. The `id`/`label`/`description`/`modelPath`
 * trio is required to match the server interface.
 */
export const ModelPresetSchema = z.object({
  // Required core fields (server interface marks these non-optional).
  id: z.string(),
  label: z.string(),
  description: z.string(),
  modelPath: z.string(),
  contextSize: z.number(),
  flashAttention: z.boolean(),
  jinja: z.boolean(),
  noContextShift: z.boolean(),

  // Optional UI/metadata.
  briefDescription: z.string().optional(),
  reasoningFormat: z.string().optional(),

  // Optional CLI knobs.
  cacheTypeK: z.string().optional(),
  cacheTypeV: z.string().optional(),
  parallelSlots: z.number().optional(),
  specType: z.string().optional(),
  specNgramSizeN: z.number().optional(),
  draftMax: z.number().optional(),
  draftMin: z.number().optional(),
  threads: z.number().optional(),
  thinkingBudget: z.number().optional(),
  cacheRam: z.number().optional(),
  cpuMoe: z.boolean().optional(),
  autoFit: z.boolean().optional(),
  fitMargin: z.number().optional(),
  gpuLayers: z.number().optional(),
  batchSize: z.number().optional(),
  ubatchSize: z.number().optional(),
  nativeToolCalling: z.boolean().optional(),
  forceNativeToolCalling: z.boolean().optional(),
  maxTokens: z.number().optional(),
  softContextBudget: z.number().optional(),
  thinkInTemplate: z.boolean().optional(),
  useModelTemplate: z.boolean().optional(),
  systemPromptExtra: z.string().optional(),

  // Sampling.
  temperature: z.number().optional(),
  topK: z.number().optional(),
  topP: z.number().optional(),
  minP: z.number().optional(),
  presencePenalty: z.number().optional(),
  repeatPenalty: z.number().optional(),

  // Vision.
  vision: z.boolean().optional(),
  mmproj: z.string().optional(),

  // Remote-API presets.
  remote: z.boolean().optional(),
  baseUrl: z.string().optional(),
  apiKeyEnv: z.string().optional(),
  remoteModelId: z.string().optional(),
  provider: z.string().optional(),
  pricing: ModelPresetPricingSchema.optional(),

  // Avatar (added 2026-04-24).
  avatarAuthor: z.string().optional(),

  // Phase E1/E2 (2026-05-13): per-preset coder-failure-mode overrides.
  forceXmlTools: z.boolean().optional(),
  qualityFlags: z.array(z.string()).optional(),

  // Enriched by GET /api/llama/presets (file size for local presets).
  modelFileSize: z.number().optional(),

  // User-driven preferences enriched by GET /api/llama/presets:
  //   `hidden`     — preset is filtered from Settings → Providers → Local
  //   `isDefault`  — preset overrides the JSON `defaultPresetId` at boot
  // Both default to false when unset; mutated via PATCH /api/llama/presets/:id.
  hidden: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});
/** Inferred type lives under a distinct name (`ModelPresetEgress`) to avoid
 *  colliding with `@bonobo/ui`'s `ModelPreset` interface — that's the type
 *  the frontend uses end-to-end. The Zod type just gates the wire shape. */
export type ModelPresetEgress = z.infer<typeof ModelPresetSchema>;

export const ModelPresetListSchema = z.array(ModelPresetSchema);
export type ModelPresetEgressList = z.infer<typeof ModelPresetListSchema>;

// ---------------------------------------------------------------------------
// GET /api/llama/config
// ---------------------------------------------------------------------------

/**
 * Wire shape of `GET /api/llama/config`.
 * Mirrors `LlamaConfig` from `@bonobo/ui` + the server's `routerMode` field.
 * Uses `.passthrough()` so future server additions don't fail validation.
 */
export const LlamaConfigSchema = z
  .object({
    binary: z.string(),
    model: z.string(),
    port: z.number(),
    extraArgs: z.array(z.string()),
    activePresetId: z.string().nullable(),
    routerMode: z.boolean().optional(),
    authToken: z.string().nullable().optional(),
  })
  .passthrough();
export type LlamaConfigEgress = z.infer<typeof LlamaConfigSchema>;

// ---------------------------------------------------------------------------
// GET /api/llama/status
// ---------------------------------------------------------------------------

export const CrashRecordSchema = z.object({
  timestamp: z.number(),
  exitCode: z.number().nullable(),
  signal: z.string(),
  uptimeMs: z.number(),
  autoRestarted: z.boolean(),
  presetId: z.string().nullable(),
});
export type CrashRecordEgress = z.infer<typeof CrashRecordSchema>;

/**
 * Wire shape of `GET /api/llama/status`.
 * Frontend only reads `crashHistory`; other fields are allowed through via passthrough.
 */
export const LlamaStatusSchema = z
  .object({
    status: z.string(),
    pid: z.number().nullable(),
    error: z.string().nullable().optional(),
    crashHistory: z.array(CrashRecordSchema).optional(),
  })
  .passthrough();
export type LlamaStatusEgress = z.infer<typeof LlamaStatusSchema>;

// ---------------------------------------------------------------------------
// GET /api/llama/speed-tests/latest
// ---------------------------------------------------------------------------

/** Map of preset ID → measured speed (tokens/s). */
export const SpeedTestLatestSchema = z.record(z.string(), z.number());
export type SpeedTestLatest = z.infer<typeof SpeedTestLatestSchema>;
