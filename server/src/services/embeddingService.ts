/**
 * Embedding service -- client for Ollama /v1/embeddings on melmbox.
 *
 * Provides text embedding, cosine similarity scoring, and an LRU cache
 * to avoid redundant embedding calls for repeated message content.
 *
 * Degrades gracefully: returns null when the embedding service is unreachable.
 *
 * Extends RemoteServiceClient for shared fetch-with-timeout and error handling.
 */

import { RemoteServiceClient } from "../utils/RemoteServiceClient.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { MELMBOX_HOST } from "../config/networkRegistry.js";

const log = createLogger("embedding");

const EMBEDDING_BASE_URL =
  process.env.EMBEDDING_BASE_URL ?? `http://${MELMBOX_HOST}:11434`;
const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL ?? "argus-ai/pplx-embed-v1-0.6b:q8_0";
const EMBEDDING_TIMEOUT_MS = Number(process.env.EMBEDDING_TIMEOUT_MS) || 5000;
const MAX_BATCH_TIMEOUT_MS = 10000;

/** Simple LRU cache for embedding vectors. */
class EmbeddingCache {
  private cache = new Map<string, number[]>();
  private maxSize: number;

  constructor(maxSize = 500) {
    this.maxSize = maxSize;
  }

  get(key: string): number[] | undefined {
    const val = this.cache.get(key);
    if (val !== undefined) {
      // Move to end (most recently used)
      this.cache.delete(key);
      this.cache.set(key, val);
    }
    return val;
  }

  set(key: string, value: number[]): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxSize) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey !== undefined) this.cache.delete(firstKey);
    }
    this.cache.set(key, value);
  }
}

class EmbeddingServiceClient extends RemoteServiceClient {
  private cache = new EmbeddingCache();

  constructor() {
    super({
      name: "Embedding",
      baseUrl: EMBEDDING_BASE_URL,
      timeoutMs: EMBEDDING_TIMEOUT_MS,
    });
  }

  /** Cache key: hash + text prefix to avoid 32-bit hash collisions. */
  private cacheKey(text: string): string {
    let hash = 5381;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
    }
    return `${hash}:${text.length}:${text.slice(0, 32)}`;
  }

  /**
   * Embed a single text string. Returns null if the service is unreachable.
   */
  async embedText(text: string): Promise<number[] | null> {
    const key = this.cacheKey(text);
    const cached = this.cache.get(key);
    if (cached) return cached;

    try {
      const res = await this.fetch("/v1/embeddings", {
        method: "POST",
        body: JSON.stringify({ model: EMBEDDING_MODEL, input: text }),
      });

      if (!res.ok) {
        log.warn(`Server error ${res.status}`);
        return null;
      }

      const data = (await res.json()) as {
        data?: Array<{ embedding: number[]; index: number }>;
      };

      const embedding = data.data?.[0]?.embedding;
      if (!embedding || embedding.length === 0) return null;

      this.cache.set(key, embedding);
      return embedding;
    } catch (err) {
      log.warn(`Unreachable: ${getErrorMessage(err)}`);
      return null;
    }
  }

  /**
   * Embed multiple texts in a single batch request.
   * Returns null entries for texts that failed.
   */
  async embedTexts(texts: string[]): Promise<(number[] | null)[]> {
    const results: (number[] | null)[] = new Array(texts.length).fill(null);
    const uncached: { index: number; text: string }[] = [];

    for (let i = 0; i < texts.length; i++) {
      const key = this.cacheKey(texts[i]);
      const cached = this.cache.get(key);
      if (cached) {
        results[i] = cached;
      } else {
        uncached.push({ index: i, text: texts[i] });
      }
    }

    if (uncached.length === 0) return results;

    const batchTimeout = Math.min(
      EMBEDDING_TIMEOUT_MS + uncached.length * 500,
      MAX_BATCH_TIMEOUT_MS,
    );

    try {
      const res = await this.fetch(
        "/v1/embeddings",
        {
          method: "POST",
          body: JSON.stringify({
            model: EMBEDDING_MODEL,
            input: uncached.map((u) => u.text),
          }),
        },
        batchTimeout,
      );

      if (!res.ok) {
        log.warn(`Batch error ${res.status}`);
        return results;
      }

      const data = (await res.json()) as {
        data?: Array<{ embedding: number[]; index: number }>;
      };

      if (data.data) {
        for (const item of data.data) {
          const uncachedEntry = uncached[item.index];
          if (
            uncachedEntry &&
            Array.isArray(item.embedding) &&
            item.embedding.length > 0
          ) {
            results[uncachedEntry.index] = item.embedding;
            this.cache.set(this.cacheKey(uncachedEntry.text), item.embedding);
          }
        }
      }

      return results;
    } catch (err) {
      log.warn(`Batch unreachable: ${getErrorMessage(err)}`);
      return results;
    }
  }
}

/** Singleton instance. */
const client = new EmbeddingServiceClient();

/** Embed a single text string. Returns null if the service is unreachable. */
export async function embedText(text: string): Promise<number[] | null> {
  return client.embedText(text);
}

/** Embed multiple texts in a single batch request. */
export async function embedTexts(
  texts: string[],
): Promise<(number[] | null)[]> {
  return client.embedTexts(texts);
}

/** Cosine similarity between two vectors. Returns 0 if inputs are invalid. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;

  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }

  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

/** Check if the embedding service is reachable. */
export async function isEmbeddingAvailable(): Promise<boolean> {
  return client.isAvailable("/v1/models");
}
