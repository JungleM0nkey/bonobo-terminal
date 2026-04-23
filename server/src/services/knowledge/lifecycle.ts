// server/src/services/knowledge/lifecycle.ts
/**
 * Knowledge module composition root.
 *
 * Registry pattern matches services/llama/llamaManager and the local-summarizer
 * service. `initKnowledge()` is called once from server/src/index.ts at startup;
 * `shutdownKnowledge()` from the SIGTERM/SIGINT handler. Tests use the
 * setForTesting / reset helpers.
 *
 * Concrete clients (qdrantStore, ollamaEmbeddings, memoryStore) are wired here
 * in subsequent phases. Until then this file holds the registry shape and the
 * test seams; getX() throws "init not called" until the wiring lands in Phase E.
 */

import type { EmbeddingProvider } from "./ports/EmbeddingProvider.js";
import type { VectorStore } from "./ports/VectorStore.js";

let _embeddingProvider: EmbeddingProvider | null = null;
let _vectorStore: VectorStore | null = null;
let _initialized = false;

export async function initKnowledge(): Promise<void> {
  if (_initialized) return;
  // Wiring lands in Phase E. Until then: skeleton only.
  _initialized = true;
}

export async function shutdownKnowledge(): Promise<void> {
  if (!_initialized) return;
  // Teardown lands in Phase E.
  _embeddingProvider = null;
  _vectorStore = null;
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

// Test seams.
export function setEmbeddingProviderForTesting(p: EmbeddingProvider | null): void {
  _embeddingProvider = p;
  _initialized = p !== null || _vectorStore !== null;
}

export function setVectorStoreForTesting(s: VectorStore | null): void {
  _vectorStore = s;
  _initialized = s !== null || _embeddingProvider !== null;
}

export function resetKnowledgeForTesting(): void {
  _embeddingProvider = null;
  _vectorStore = null;
  _initialized = false;
}
