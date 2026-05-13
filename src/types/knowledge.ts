/**
 * Mirror of `server/src/config/knowledgeConfig.ts` — keep in sync with the
 * backend `KnowledgeConfig` shape. The UI edits a subset (url/collection/
 * baseUrl/model/dimensions) but echoes the full body back on PUT so unseen
 * fields (apiKey/timeoutMs/cacheSize/maxInputTokens) round-trip unchanged.
 */

export interface VectorStoreConfig {
  provider: "qdrant";
  url: string;
  collection: string;
  /** Redacted to "***" by GET; preserved on round-trip. */
  apiKey: string | null;
  timeoutMs: number;
}

export interface EmbeddingsConfig {
  provider: "ollama";
  baseUrl: string;
  model: string;
  /** null = auto-detect from a live embed call. */
  dimensions: number | null;
  timeoutMs: number;
  cacheSize: number;
  maxInputTokens: number;
}

export interface KnowledgeConfig {
  vectorStore: VectorStoreConfig;
  embeddings: EmbeddingsConfig;
}

export interface KnowledgeProbeResult {
  vectorStore: { ok: boolean; error?: string; vectorSize?: number };
  embeddings: { ok: boolean; error?: string; model?: string; dimensions?: number };
}

export interface KnowledgeDimMismatch {
  code: "VECTOR_DIM_MISMATCH";
  collection: string;
  existingVectorSize: number;
  expectedVectorSize: number;
  pointCount: number;
}
