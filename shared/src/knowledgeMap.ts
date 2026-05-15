/**
 * Egress schemas — shapes returned by `GET /api/system/knowledge-map` and
 * its SSE sibling `GET /api/system/knowledge-map/subscribe`.
 *
 * The payload drives the 2D knowledge-map React Flow view
 * (src/components/knowledge-map/). It's a composite of live service state
 * (llama, embedding, Qdrant, MCP) plus a declarative tool taxonomy derived
 * from the backend's tool-definition constants — the frontend renders nodes
 * from this data instead of hand-typing tool lists.
 *
 * Server source: server/src/routes/system.ts GET /system/knowledge-map
 * Frontend source: src/components/knowledge-map/knowledgeMapData.ts:buildGraph
 */

import { z } from "zod";

// ──────────────────────────────────────────────────────────────────
// LLM summary
// ──────────────────────────────────────────────────────────────────

export const KnowledgeMapLlmSchema = z.object({
  status: z.string(),
  preset: z.string().nullable(),
  presetLabel: z.string().nullable(),
  remote: z.boolean(),
  /** Provider id when `remote === true` (e.g. "synthetic", "deepinfra",
   *  "anthropic"). Null for local presets. Surfaced on the model node in
   *  the Knowledge Map so the user can see which API is serving requests. */
  provider: z.string().nullable(),
  contextSize: z.number().nullable(),
  nativeToolCalling: z.boolean(),
});
export type KnowledgeMapLlm = z.infer<typeof KnowledgeMapLlmSchema>;

// ──────────────────────────────────────────────────────────────────
// External services (melmbox)
// ──────────────────────────────────────────────────────────────────

export const EmbeddingCacheStatsSchema = z.object({
  size: z.number(),
  maxSize: z.number(),
  hits: z.number(),
  misses: z.number(),
  hitRate: z.number(),
});

export const EmbeddingStatsSchema = z.object({
  model: z.string(),
  host: z.string(),
  dimensions: z.number(),
  quantization: z.string().nullable(),
  parameterSize: z.string().nullable(),
  family: z.string().nullable(),
  cache: EmbeddingCacheStatsSchema,
});
export type EmbeddingStats = z.infer<typeof EmbeddingStatsSchema>;

export const QdrantStatsSchema = z.object({
  collectionName: z.string(),
  host: z.string(),
  pointCount: z.number(),
  segmentCount: z.number(),
  vectorSize: z.number(),
  distance: z.string(),
  diskUsageBytes: z.number(),
});
export type QdrantStats = z.infer<typeof QdrantStatsSchema>;

export const KnowledgeMapMelmboxSchema = z.object({
  embedding: z.boolean(),
  summarizer: z.boolean(),
  embeddingModel: z.string(),
  summarizerModel: z.string(),
  embeddingStats: EmbeddingStatsSchema.optional(),
  qdrantStats: QdrantStatsSchema.optional(),
});
export type KnowledgeMapMelmbox = z.infer<typeof KnowledgeMapMelmboxSchema>;

// ──────────────────────────────────────────────────────────────────
// MCP servers
// ──────────────────────────────────────────────────────────────────

export const KnowledgeMapMcpServerSchema = z.object({
  name: z.string(),
  tools: z.array(z.string()),
});
export type KnowledgeMapMcpServer = z.infer<typeof KnowledgeMapMcpServerSchema>;

// ──────────────────────────────────────────────────────────────────
// Tool taxonomy
// ──────────────────────────────────────────────────────────────────

/**
 * One visualized tool group. `id` is stable and used as the node id on the
 * frontend. `alwaysOn` differentiates the core + meta tools (injected every
 * request) from keyword-triggered and conditional groups. `condition` is a
 * short human-readable string shown in the node detail — empty for always-on
 * and keyword-triggered groups that match on trigger keywords already.
 */
export const KnowledgeMapToolGroupSchema = z.object({
  id: z.string(),
  label: z.string(),
  tools: z.array(z.string()),
  alwaysOn: z.boolean(),
  condition: z.string().optional(),
});
export type KnowledgeMapToolGroup = z.infer<typeof KnowledgeMapToolGroupSchema>;

export const KnowledgeMapToolsSchema = z.object({
  registered: z.array(z.string()),
  count: z.number(),
  groups: z.array(KnowledgeMapToolGroupSchema),
});
export type KnowledgeMapTools = z.infer<typeof KnowledgeMapToolsSchema>;

// ──────────────────────────────────────────────────────────────────
// Last tool selection (global, consumed by the Toolbox settings bar)
// ──────────────────────────────────────────────────────────────────

/**
 * Snapshot of the most recent `selectToolsWithMeta()` run. Drives the
 * tool-budget progress bar in the Toolbox settings panel. Scoped globally
 * (not per conversation) — the settings view shows whatever the last round
 * picked.
 *
 * Server source: server/src/services/sessionState.ts:LastToolSelection
 * Frontend consumer: src/components/settings/ToolBudgetBar.tsx
 */
export const LastToolSelectionSchema = z.object({
  triggersFired: z.array(z.string()),
  toolCount: z.number(),
  toolCap: z.number(),
  mcpToolsCount: z.number(),
  discoverableCount: z.number(),
});
export type LastToolSelection = z.infer<typeof LastToolSelectionSchema>;

// ──────────────────────────────────────────────────────────────────
// Full response
// ──────────────────────────────────────────────────────────────────

export const KnowledgeMapResponseSchema = z.object({
  llm: KnowledgeMapLlmSchema,
  melmbox: KnowledgeMapMelmboxSchema,
  mcp: z.array(KnowledgeMapMcpServerSchema),
  tools: KnowledgeMapToolsSchema,
  lastToolSelection: LastToolSelectionSchema.nullable(),
});
export type KnowledgeMapResponse = z.infer<typeof KnowledgeMapResponseSchema>;
