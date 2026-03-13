/**
 * Embedding service -- client for Ollama /v1/embeddings on melmbox.
 *
 * Provides text embedding, cosine similarity scoring, and an LRU cache
 * to avoid redundant embedding calls for repeated message content.
 *
 * Degrades gracefully: returns null when the embedding service is unreachable.
 */

import { getErrorMessage } from "../utils/errorMessage.js";

const EMBEDDING_BASE_URL = (
  process.env.EMBEDDING_BASE_URL ?? "http://192.168.30.50:11434"
).replace(/\/+$/, "");
const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL ?? "qwen3-embedding:0.6b";
const EMBEDDING_TIMEOUT_MS = Number(process.env.EMBEDDING_TIMEOUT_MS) || 5000;
const MAX_BATCH_TIMEOUT_MS = 30000;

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

const cache = new EmbeddingCache();

/** Cache key: hash + text prefix to avoid 32-bit hash collisions. */
function cacheKey(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return `${hash}:${text.length}:${text.slice(0, 32)}`;
}

/**
 * Embed a single text string. Returns null if the service is unreachable.
 */
export async function embedText(text: string): Promise<number[] | null> {
  const key = cacheKey(text);
  const cached = cache.get(key);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EMBEDDING_TIMEOUT_MS);

  try {
    const res = await fetch(`${EMBEDDING_BASE_URL}/v1/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: EMBEDDING_MODEL, input: text }),
      signal: controller.signal,
    });

    if (!res.ok) {
      console.warn(`[embedding] Server error ${res.status}`);
      return null;
    }

    const data = (await res.json()) as {
      data?: Array<{ embedding: number[]; index: number }>;
    };

    const embedding = data.data?.[0]?.embedding;
    if (!embedding || embedding.length === 0) return null;

    cache.set(key, embedding);
    return embedding;
  } catch (err) {
    console.warn(`[embedding] Unreachable: ${getErrorMessage(err)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Embed multiple texts in a single batch request.
 * Returns null entries for texts that failed.
 */
export async function embedTexts(
  texts: string[],
): Promise<(number[] | null)[]> {
  const results: (number[] | null)[] = new Array(texts.length).fill(null);
  const uncached: { index: number; text: string }[] = [];

  for (let i = 0; i < texts.length; i++) {
    const key = cacheKey(texts[i]);
    const cached = cache.get(key);
    if (cached) {
      results[i] = cached;
    } else {
      uncached.push({ index: i, text: texts[i] });
    }
  }

  if (uncached.length === 0) return results;

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.min(EMBEDDING_TIMEOUT_MS + uncached.length * 500, MAX_BATCH_TIMEOUT_MS),
  );

  try {
    const res = await fetch(`${EMBEDDING_BASE_URL}/v1/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: EMBEDDING_MODEL,
        input: uncached.map((u) => u.text),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      console.warn(`[embedding] Batch error ${res.status}`);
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
          cache.set(cacheKey(uncachedEntry.text), item.embedding);
        }
      }
    }

    return results;
  } catch (err) {
    console.warn(`[embedding] Batch unreachable: ${getErrorMessage(err)}`);
    return results;
  } finally {
    clearTimeout(timer);
  }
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(`${EMBEDDING_BASE_URL}/v1/models`, {
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
