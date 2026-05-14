/**
 * OllamaEmbeddings — EmbeddingProvider implementation backed by Ollama /v1/embeddings.
 *
 * Implements the EmbeddingProvider port. Transport failures THROW (no soft-degradation
 * — that is the caller's responsibility). isAvailable() returns false on any error.
 *
 * Includes an LRU cache to avoid redundant embedding calls for repeated inputs.
 */

import { RemoteServiceClient } from "../../../utils/RemoteServiceClient.js";
import { resolveCapabilityBaseUrl } from "../../capabilities/resolveUrl.js";
import type { EmbeddingProvider } from "../ports/EmbeddingProvider.js";
import type { EmbeddingInfo } from "../ports/types.js";

// ── Defaults pulled from env (match original embeddingService.ts) ────────────

function defaultBaseUrl(): string {
  // Precedence: explicit env var → bound `embed` capability → empty (consumer degrades).
  return process.env.EMBEDDING_BASE_URL ?? resolveCapabilityBaseUrl("embed") ?? "";
}
const DEFAULT_MODEL = process.env.EMBEDDING_MODEL ?? "argus-ai/pplx-embed-v1-0.6b:q8_0";
const DEFAULT_TIMEOUT_MS = Number(process.env.EMBEDDING_TIMEOUT_MS) || 5000;
const DEFAULT_CACHE_SIZE = 500;
const DEFAULT_DIMENSIONS = 1024;
const MAX_BATCH_TIMEOUT_MS = 10000;

// pplx-embed-v1 has a 512-token context window; 8192 is a safe fallback for
// unknown models (maxInputTokens is informational, not gating logic).
const DEFAULT_MAX_INPUT_TOKENS = 512;

// ── LRU cache ────────────────────────────────────────────────────────────────

/** Simple LRU cache for embedding vectors (moved from embeddingService.ts). */
class EmbeddingCache {
  private cache = new Map<string, number[]>();
  private maxSize: number;
  private _hits = 0;
  private _misses = 0;

  constructor(maxSize = DEFAULT_CACHE_SIZE) {
    this.maxSize = maxSize;
  }

  get(key: string): number[] | undefined {
    const val = this.cache.get(key);
    if (val !== undefined) {
      this._hits++;
      // Move to end (most recently used)
      this.cache.delete(key);
      this.cache.set(key, val);
    } else {
      this._misses++;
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

  stats(): { size: number; maxSize: number; hits: number; misses: number; hitRate: number } {
    const total = this._hits + this._misses;
    return {
      size: this.cache.size,
      maxSize: this.maxSize,
      hits: this._hits,
      misses: this._misses,
      hitRate: total > 0 ? this._hits / total : 0,
    };
  }
}

// ── Constructor config ────────────────────────────────────────────────────────

export interface OllamaEmbeddingsConfig {
  /** Base URL for the Ollama server. Defaults to env EMBEDDING_BASE_URL. */
  baseUrl?: string;
  /** Ollama model name. Defaults to env EMBEDDING_MODEL. */
  model?: string;
  /** Expected embedding dimensions (informational). Defaults to 1024. */
  dimensions?: number;
  /** Per-request timeout in ms. Defaults to env EMBEDDING_TIMEOUT_MS or 5000. */
  timeoutMs?: number;
  /** LRU cache capacity. Defaults to 500. */
  cacheSize?: number;
  /** Max input tokens (informational). Defaults to 512. */
  maxInputTokens?: number;
}

// ── OllamaEmbeddings ──────────────────────────────────────────────────────────

/**
 * EmbeddingProvider backed by Ollama /v1/embeddings.
 *
 * - embedQuery / embedDocuments THROW on transport failure.
 * - isAvailable() catches all errors and returns false.
 * - getCacheStats() returns LRU hit/miss counters for health/metrics use.
 */
export class OllamaEmbeddings extends RemoteServiceClient implements EmbeddingProvider {
  private readonly _model: string;
  private _dimensions: number;
  private readonly _maxInputTokens: number;
  private readonly _cache: EmbeddingCache;

  // Snapshot of last isAvailable() result; updated by isAvailable() calls.
  private _available = false;

  constructor(config: OllamaEmbeddingsConfig = {}) {
    super({
      name: "OllamaEmbeddings",
      baseUrl: config.baseUrl ?? defaultBaseUrl(),
      timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    this._model = config.model ?? DEFAULT_MODEL;
    this._dimensions = config.dimensions ?? DEFAULT_DIMENSIONS;
    this._maxInputTokens = config.maxInputTokens ?? DEFAULT_MAX_INPUT_TOKENS;
    this._cache = new EmbeddingCache(config.cacheSize ?? DEFAULT_CACHE_SIZE);
  }

  // ── EmbeddingProvider.info ──────────────────────────────────────────────────

  get info(): EmbeddingInfo {
    return {
      model: this._model,
      dimensions: this._dimensions,
      maxInputTokens: this._maxInputTokens,
      available: this._available,
      host: this.baseUrl,
    };
  }

  // ── Cache key ───────────────────────────────────────────────────────────────

  /** djb2-based cache key: hash + length + prefix to reduce collisions. */
  private cacheKey(text: string): string {
    let hash = 5381;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
    }
    return `${hash}:${text.length}:${text.slice(0, 32)}`;
  }

  // ── EmbeddingProvider.embedQuery ────────────────────────────────────────────

  /**
   * Embed a single text. Returns cached vector if available.
   * THROWS on HTTP or transport failure — callers must handle errors.
   */
  async embedQuery(text: string): Promise<number[]> {
    const key = this.cacheKey(text);
    const cached = this._cache.get(key);
    if (cached) return cached;

    const res = await this.fetch("/v1/embeddings", {
      method: "POST",
      body: JSON.stringify({ model: this._model, input: text }),
    });

    if (!res.ok) {
      const errText = await this.errorText(res);
      throw new Error(`OllamaEmbeddings: server error ${res.status}: ${errText}`);
    }

    const data = (await res.json()) as {
      data?: Array<{ embedding: number[]; index: number }>;
    };

    const embedding = data.data?.[0]?.embedding;
    if (!embedding || embedding.length === 0) {
      throw new Error(`OllamaEmbeddings: empty embedding in response for model ${this._model}`);
    }

    this._cache.set(key, embedding);
    this._available = true;
    return embedding;
  }

  // ── EmbeddingProvider.embedDocuments ────────────────────────────────────────

  /**
   * Embed multiple texts in a single batch request.
   * Cache is checked per-text; only uncached texts are sent.
   * THROWS if the batch request fails — no partial results on network failure.
   */
  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    const results: (number[] | null)[] = new Array(texts.length).fill(null);
    const uncached: { index: number; text: string }[] = [];

    for (let i = 0; i < texts.length; i++) {
      const key = this.cacheKey(texts[i]!);
      const cached = this._cache.get(key);
      if (cached) {
        results[i] = cached;
      } else {
        uncached.push({ index: i, text: texts[i]! });
      }
    }

    if (uncached.length > 0) {
      const batchTimeout = Math.min(
        this.timeoutMs + uncached.length * 500,
        MAX_BATCH_TIMEOUT_MS,
      );

      const res = await this.fetch(
        "/v1/embeddings",
        {
          method: "POST",
          body: JSON.stringify({
            model: this._model,
            input: uncached.map((u) => u.text),
          }),
        },
        batchTimeout,
      );

      if (!res.ok) {
        const errText = await this.errorText(res);
        throw new Error(`OllamaEmbeddings: batch server error ${res.status}: ${errText}`);
      }

      const data = (await res.json()) as {
        data?: Array<{ embedding: number[]; index: number }>;
      };

      if (!data.data) {
        throw new Error(`OllamaEmbeddings: batch response missing data array`);
      }

      for (const item of data.data) {
        const uncachedEntry = uncached[item.index];
        if (
          uncachedEntry &&
          Array.isArray(item.embedding) &&
          item.embedding.length > 0
        ) {
          results[uncachedEntry.index] = item.embedding;
          this._cache.set(this.cacheKey(uncachedEntry.text), item.embedding);
        }
      }

      // If any result is still null after a successful response, it's a protocol
      // error (unexpected missing index). Throw to signal whole-batch failure.
      for (let i = 0; i < results.length; i++) {
        if (results[i] === null) {
          throw new Error(
            `OllamaEmbeddings: batch result missing embedding at index ${i}`,
          );
        }
      }
    }

    this._available = true;
    return results as number[][];
  }

  // ── EmbeddingProvider.isAvailable ───────────────────────────────────────────

  /** Returns false on any transport or HTTP failure. Updates the available snapshot. */
  async isAvailable(): Promise<boolean> {
    try {
      const res = await this.fetch("/v1/models", undefined, 2000);
      this._available = res.ok;
    } catch {
      this._available = false;
    }
    return this._available;
  }

  // ── Cache stats (extra surface, not part of EmbeddingProvider port) ─────────

  /** LRU cache statistics for health-check / metrics endpoints. */
  getCacheStats(): { hits: number; misses: number; size: number; maxSize: number; hitRate: number } {
    return this._cache.stats();
  }

  // ── Dimension probe ─────────────────────────────────────────────────────────

  /**
   * Embed a sentinel string and return the actual vector length. Updates
   * `info.dimensions` so subsequent reads reflect the live value. Used by
   * the lifecycle layer when `knowledge-config.embeddings.dimensions` is
   * null (auto-detect mode).
   *
   * Throws on transport failure — callers should treat that as a config
   * problem (unreachable host or model not pulled).
   */
  async probeDimensions(): Promise<number> {
    const vec = await this.embedQuery("dim-probe");
    this._dimensions = vec.length;
    return vec.length;
  }

  // ── Model info (Ollama /api/show) ────────────────────────────────────────────

  /**
   * Fetch model metadata from Ollama /api/show.
   * Returns null on any failure (best-effort call).
   */
  async getModelInfo(): Promise<{
    quantization: string | null;
    parameterSize: string | null;
    family: string | null;
  } | null> {
    try {
      const res = await this.fetch("/api/show", {
        method: "POST",
        body: JSON.stringify({ name: this._model }),
      }, 2000);
      if (!res.ok) return null;
      const info = (await res.json()) as {
        details?: { quantization_level?: string; parameter_size?: string; family?: string };
      };
      return {
        quantization: info.details?.quantization_level ?? null,
        parameterSize: info.details?.parameter_size ?? null,
        family: info.details?.family ?? null,
      };
    } catch {
      return null;
    }
  }
}
