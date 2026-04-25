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
import { createLogger } from "../../utils/logger.js";

const log = createLogger("knowledge:lifecycle");

let _embeddingProvider: EmbeddingProvider | null = null;
let _vectorStore: VectorStore | null = null;
let _memoryStore: MemoryStore | null = null;
let _initialized = false;
let _initPromise: Promise<void> | null = null;

export async function initKnowledge(): Promise<void> {
  if (_initialized) return;
  if (_initPromise) return _initPromise;
  _initPromise = (async () => {
    try {
      _embeddingProvider = new OllamaEmbeddings();
      const qdrant = new QdrantStore();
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
      _vectorStore = qdrant;
      _memoryStore = new MemoryStore({ embeddings: _embeddingProvider, vectorStore: _vectorStore });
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

export function getEmbeddingProvider(): EmbeddingProvider {
  if (!_embeddingProvider) {
    throw new Error("Knowledge: embedding provider not initialized — call initKnowledge() first");
  }
  return _embeddingProvider;
}

export function getVectorStore(): VectorStore {
  if (!_vectorStore) {
    throw new Error("Knowledge: vector store not initialized — call initKnowledge() first");
  }
  return _vectorStore;
}

export function getMemoryStore(): MemoryStore {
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
}
