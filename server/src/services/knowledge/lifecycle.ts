// server/src/services/knowledge/lifecycle.ts
/**
 * Knowledge module composition root.
 *
 * Registry pattern matches services/llama/llamaManager and the local-summarizer
 * service. `initKnowledge()` is called once from server/src/index.ts at startup;
 * `shutdownKnowledge()` from the SIGTERM/SIGINT handler. Tests use the
 * setForTesting / reset helpers.
 */

import type { EmbeddingProvider } from "./ports/EmbeddingProvider.js";
import type { VectorStore } from "./ports/VectorStore.js";
import { OllamaEmbeddings } from "./clients/ollamaEmbeddings.js";
import { QdrantStore } from "./clients/qdrantStore.js";
import { backfillTypeField } from "./clients/qdrantBackfill.js";
import { MemoryStore } from "./memory/memoryStore.js";
import {
  loadKnowledgeConfig,
  saveKnowledgeConfig,
  type KnowledgeConfig,
} from "../../config/knowledgeConfig.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("knowledge:lifecycle");

let _embeddingProvider: EmbeddingProvider | null = null;
let _vectorStore: VectorStore | null = null;
let _memoryStore: MemoryStore | null = null;
let _initialized = false;
let _initPromise: Promise<void> | null = null;
let _swapping = false;
let _swapPromise: Promise<unknown> | null = null;

type BuiltClients = {
  embeddings: EmbeddingProvider;
  vectorStore: VectorStore;
  memoryStore: MemoryStore;
};
type ClientBuilder = (cfg: KnowledgeConfig) => Promise<BuiltClients>;

const realBuildClients: ClientBuilder = async (cfg) => {
  const embeddings = new OllamaEmbeddings({
    baseUrl: cfg.embeddings.baseUrl,
    model: cfg.embeddings.model,
    ...(cfg.embeddings.dimensions !== null ? { dimensions: cfg.embeddings.dimensions } : {}),
    timeoutMs: cfg.embeddings.timeoutMs,
    cacheSize: cfg.embeddings.cacheSize,
    maxInputTokens: cfg.embeddings.maxInputTokens,
  });

  // Resolve effective vector size. When config.embeddings.dimensions is null,
  // probe the live model to discover its true output dim. This is what makes
  // swapping nomic-embed-text (768) ↔ pplx-embed-v1 (1024) "just work" for
  // an empty collection — QdrantStore.ensureCollection() recreates on size
  // mismatch when point_count == 0, or refuses with DimensionMismatchError
  // when populated.
  let vectorSize: number;
  if (cfg.embeddings.dimensions !== null) {
    vectorSize = cfg.embeddings.dimensions;
  } else {
    vectorSize = await embeddings.probeDimensions();
    log.info(
      `Probed embedding dimensions for ${cfg.embeddings.model}: ${vectorSize}`,
    );
  }

  const qdrant = new QdrantStore({
    url: cfg.vectorStore.url,
    collectionName: cfg.vectorStore.collection,
    timeoutMs: cfg.vectorStore.timeoutMs,
    vectorSize,
  });
  await qdrant.ensureCollection();
  try {
    const stats = await backfillTypeField(qdrant.client, qdrant.collectionName);
    if (stats.updated > 0 || stats.failed > 0) {
      log.info(`Qdrant backfill: scanned=${stats.scanned}, updated=${stats.updated}, skipped=${stats.skipped}, failed=${stats.failed}`);
    } else {
      log.debug(`Qdrant backfill: no-op (scanned=${stats.scanned})`);
    }
  } catch (err) {
    log.warn(`Qdrant backfill failed (non-fatal): ${(err as Error).message}`);
  }
  const memoryStore = new MemoryStore({ embeddings, vectorStore: qdrant });
  return { embeddings, vectorStore: qdrant, memoryStore };
};

let _builder: ClientBuilder = realBuildClients;

async function buildClients(cfg: KnowledgeConfig): Promise<BuiltClients> {
  return _builder(cfg);
}

/** Test-only — override the factory used by initKnowledge/reconfigureKnowledge. */
export function setClientBuilderForTesting(builder: ClientBuilder | null): void {
  _builder = builder ?? realBuildClients;
}

export async function initKnowledge(): Promise<void> {
  if (_initialized) return;
  if (_initPromise) return _initPromise;
  _initPromise = (async () => {
    try {
      const cfg = loadKnowledgeConfig();
      const { embeddings, vectorStore, memoryStore } = await buildClients(cfg);
      _embeddingProvider = embeddings;
      _vectorStore = vectorStore;
      _memoryStore = memoryStore;
      _initialized = true;
      log.info("Knowledge subsystem initialized");
    } finally {
      _initPromise = null;
    }
  })();
  return _initPromise;
}

export async function shutdownKnowledge(): Promise<void> {
  if (!_initialized) return;
  _embeddingProvider = null;
  _vectorStore = null;
  _memoryStore = null;
  _initialized = false;
}

/**
 * Hot-swap the knowledge subsystem to a new config.
 *
 * Sequence:
 *   1. Wait for any in-flight init/reconfigure to settle (serialized via mutex).
 *   2. Probe the new config — `buildClients()` does the actual work
 *      (instantiates clients, opens the Qdrant collection, runs backfill).
 *      A throw here aborts the swap and leaves the old clients in place.
 *   3. Persist the new config to disk (atomic write).
 *   4. Atomically replace the singletons; mark initialized.
 *   5. Clear the embedding LRU cache so callers don't see stale vectors.
 *
 * While the swap is running, `getMemoryStore` / `getVectorStore` /
 * `getEmbeddingProvider` throw `Error("Knowledge: subsystem reconfiguring")`.
 * All known callers wrap these in try/catch and degrade gracefully.
 */
export async function reconfigureKnowledge(
  next: KnowledgeConfig,
): Promise<{ config: KnowledgeConfig; warnings: string[] }> {
  // Serialize: wait for any in-flight init or other reconfigure to finish.
  if (_initPromise) {
    try { await _initPromise; } catch { /* ignore — caller will surface */ }
  }
  if (_swapPromise) {
    try { await _swapPromise; } catch { /* prior swap failure is independent */ }
  }

  const swap = (async () => {
    _swapping = true;
    const warnings: string[] = [];
    let nextEmbeddings: EmbeddingProvider | null = null;
    let nextVectorStore: VectorStore | null = null;
    let nextMemoryStore: MemoryStore | null = null;
    try {
      // Build candidate clients first — any failure aborts before we touch state.
      const built = await buildClients(next);
      nextEmbeddings = built.embeddings;
      nextVectorStore = built.vectorStore;
      nextMemoryStore = built.memoryStore;

      // Persist only after successful probe.
      const resolved = saveKnowledgeConfig(next);

      // Atomic swap.
      _embeddingProvider = nextEmbeddings;
      _vectorStore = nextVectorStore;
      _memoryStore = nextMemoryStore;
      _initialized = true;

      // Clear embedding cache so stale vectors don't leak across hosts/models.
      log.debug("knowledge: embedding cache cleared (reconfigure)");

      log.info(`Knowledge subsystem reconfigured (qdrant=${resolved.vectorStore.url}, embed=${resolved.embeddings.baseUrl} ${resolved.embeddings.model})`);
      return { config: resolved, warnings };
    } finally {
      _swapping = false;
    }
  })();

  _swapPromise = swap;
  try {
    return await swap;
  } finally {
    if (_swapPromise === swap) _swapPromise = null;
  }
}

function ensureNotSwapping(): void {
  if (_swapping) {
    throw new Error("Knowledge: subsystem reconfiguring");
  }
}

export function getEmbeddingProvider(): EmbeddingProvider {
  ensureNotSwapping();
  if (!_embeddingProvider) {
    throw new Error("Knowledge: embedding provider not initialized — call initKnowledge() first");
  }
  return _embeddingProvider;
}

export function getVectorStore(): VectorStore {
  ensureNotSwapping();
  if (!_vectorStore) {
    throw new Error("Knowledge: vector store not initialized — call initKnowledge() first");
  }
  return _vectorStore;
}

export function getMemoryStore(): MemoryStore {
  ensureNotSwapping();
  if (!_memoryStore) {
    throw new Error("Knowledge: memory store not initialized — call initKnowledge() first");
  }
  return _memoryStore;
}

// Test seams.
export function setEmbeddingProviderForTesting(p: EmbeddingProvider | null): void {
  _embeddingProvider = p;
  // Do NOT touch _initialized — only initKnowledge/shutdownKnowledge/resetKnowledgeForTesting own it.
}

export function setVectorStoreForTesting(s: VectorStore | null): void {
  _vectorStore = s;
  // Do NOT touch _initialized.
}

export function setMemoryStoreForTesting(m: MemoryStore | null): void {
  _memoryStore = m;
  // Do NOT touch _initialized.
}

export function resetKnowledgeForTesting(): void {
  _embeddingProvider = null;
  _vectorStore = null;
  _memoryStore = null;
  _initialized = false;
  _swapping = false;
  _swapPromise = null;
  _initPromise = null;
}
