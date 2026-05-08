// server/src/services/knowledge/ports/types.ts
/**
 * Knowledge module — shared type vocabulary.
 *
 * Owned by ports/ because every other knowledge submodule (clients, memory,
 * ingestion, retrieval, graph) imports from here. No transport details, no
 * implementation imports — pure data shapes.
 */

import type { ChatMessage } from "../../../types/index.js";

// ── Discriminator + metadata union ──────────────────────────────────────────

export type MemoryType = "fact" | "documentChunk" | "conversationArchive";

export interface FactMetadata {
  type: "fact";
  source: "user" | "extracted";
  conversationId?: string;
  tags?: string[];
  extractedAt: number;
}

export interface DocumentChunkMetadata {
  type: "documentChunk";
  documentId: string;
  documentName: string;
  chunkIndex: number;
  chunkCount: number;
  sectionTitle?: string;
  isSummary?: boolean;
}

export interface ConversationArchiveMetadata {
  type: "conversationArchive";
  conversationId: string;
  messageRange: [number, number];
  archivedAt: number;
}

export type MemoryMetadata =
  | FactMetadata
  | DocumentChunkMetadata
  | ConversationArchiveMetadata;

// ── Read shapes ──────────────────────────────────────────────────────────────

export interface MemoryRecord<M extends MemoryMetadata = MemoryMetadata> {
  id: string;
  text: string;
  metadata: M;
  timestamp: number;
}

export interface SearchHit<M extends MemoryMetadata = MemoryMetadata> {
  id: string;
  text: string;
  score: number;
  metadata: M;
  timestamp: number;
}

// ── Ingestion shapes ────────────────────────────────────────────────────────

export interface Document {
  filename: string;
  content: string;
  source: string;
  conversationId?: string;
}

export interface Chunk {
  text: string;
  index: number;
  total: number;
  sectionTitle?: string;
}

export interface Fact {
  text: string;
  conversationId: string;
}

export interface IngestResult {
  documentId: string;
  filename: string;
  chunkCount: number;
  bytesIngested: number;
  deduped: boolean;
}

// ── Port metadata + filter shapes ────────────────────────────────────────────

export interface EmbeddingInfo {
  model: string;
  dimensions: number;
  maxInputTokens: number;
  available: boolean;
  /** Resolved base URL of the upstream embedding service. */
  host: string;
}

export interface SearchFilter {
  types?: MemoryType[];
  tags?: string[];
  conversationId?: string;
  documentId?: string;
}

export interface ScrollOptions {
  limit?: number;
  filter?: SearchFilter;
  recentFirst?: boolean;
}

export interface CollectionStats {
  name: string;
  pointCount: number;
  vectorDimensions: number;
  segmentCount?: number;       // NEW — populated from Qdrant segments_count
  diskUsageBytes?: number;     // NEW — populated from Qdrant disk_data_size
  indexedAt?: number;
}

export type { ChatMessage };
