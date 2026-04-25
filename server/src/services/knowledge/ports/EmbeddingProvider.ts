// server/src/services/knowledge/ports/EmbeddingProvider.ts
import type { EmbeddingInfo } from "./types.js";

export interface EmbeddingProvider {
  readonly info: EmbeddingInfo;

  embedQuery(text: string): Promise<number[]>;

  embedDocuments(texts: string[]): Promise<number[][]>;

  isAvailable(): Promise<boolean>;
}
