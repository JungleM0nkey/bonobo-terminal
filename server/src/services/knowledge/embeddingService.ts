/**
 * @deprecated Re-export shim. Implementation moved to ./clients/ollamaEmbeddings
 * (an EmbeddingProvider impl). Plan 3 will migrate consumers to the
 * lifecycle.getEmbeddingProvider() pattern; this shim is removed at that point.
 *
 * Degrades gracefully: all functions return null when the embedding service is
 * unreachable (wrapping the throw-on-failure class methods below).
 */

import { OllamaEmbeddings } from "./clients/ollamaEmbeddings.js";
import { MELMBOX_HOST } from "../../config/networkRegistry.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("embedding-shim");

// Mirror the default used inside OllamaEmbeddings so getEmbeddingStats can report host.
const EMBEDDING_BASE_URL =
  process.env.EMBEDDING_BASE_URL ?? `http://${MELMBOX_HOST}:11434`;

// Singleton — the env-driven defaults match the original file's behavior.
const provider = new OllamaEmbeddings({});

// ── Legacy API (null-on-failure) ─────────────────────────────────────────────

/** Embed a single text string. Returns null if the service is unreachable. */
export async function embedText(text: string): Promise<number[] | null> {
  try {
    return await provider.embedQuery(text);
  } catch (err) {
    log.warn(`embedText failed: ${getErrorMessage(err)}`);
    return null;
  }
}

/** Embed multiple texts in a single batch request. Returns null entries on failure. */
export async function embedTexts(
  texts: string[],
): Promise<(number[] | null)[]> {
  try {
    // The underlying class throws on any batch failure. When it does, we fall
    // back to individual per-text embeddings to preserve the original semantics
    // (partial results where possible).
    return await provider.embedDocuments(texts);
  } catch {
    // Batch failed — attempt individual embeddings (graceful degradation)
    const results = await Promise.all(
      texts.map(async (t) => {
        try {
          return await provider.embedQuery(t);
        } catch {
          return null;
        }
      }),
    );
    return results;
  }
}

/** Check if the embedding service is reachable. */
export async function isEmbeddingAvailable(): Promise<boolean> {
  return provider.isAvailable();
}

// ── EmbeddingStats interface (exact original shape) ──────────────────────────

export interface EmbeddingStats {
  model: string;
  host: string;
  dimensions: number;
  quantization: string | null;
  parameterSize: string | null;
  family: string | null;
  cache: { size: number; maxSize: number; hits: number; misses: number; hitRate: number };
}

/** Return live embedding service stats including cache and model info. */
export async function getEmbeddingStats(): Promise<EmbeddingStats | null> {
  try {
    const modelInfo = await provider.getModelInfo();
    const cacheStats = provider.getCacheStats();
    return {
      model: provider.info.model,
      host: EMBEDDING_BASE_URL,
      dimensions: provider.info.dimensions,
      quantization: modelInfo?.quantization ?? null,
      parameterSize: modelInfo?.parameterSize ?? null,
      family: modelInfo?.family ?? null,
      cache: cacheStats,
    };
  } catch (err) {
    log.warn(`getEmbeddingStats failed: ${getErrorMessage(err)}`);
    return null;
  }
}

// ── Pure utility (no transport) ──────────────────────────────────────────────

/**
 * Cosine similarity between two vectors.
 * Returns 0 if inputs are invalid (different lengths or zero-norm).
 * Preserved here since callers import from this path.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;

  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    magA += a[i]! * a[i]!;
    magB += b[i]! * b[i]!;
  }

  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}
