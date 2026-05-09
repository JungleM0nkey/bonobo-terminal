/**
 * Knowledge Service — orchestrates document ingestion, listing, and deletion.
 *
 * Responsibilities:
 *  - SHA-256 dedup check before ingesting
 *  - Chunk documents via documentChunker
 *  - Save chunks to Qdrant in parallel batches
 *  - Record in SQLite index (knowledgeIndex)
 *  - Chat export formatting
 *  - Deletion cascades: Qdrant + SQLite
 */

import { chunkDocument } from "./documentChunker.js";
import {
  indexDocument,
  listIndexedDocuments,
  getChunkMemoryIds,
  removeDocument,
  findByContentHash,
  getDocumentContent as getDocumentContentFromIndex,
} from "./knowledgeIndex.js";
import { memoryService } from "./memoryService.js";
import { summarizeText } from "../summarizer/index.js";
import type { DocumentSummary } from "./knowledgeIndex.js";
import type { MemoryEntry } from "./memoryService.js";
import { createLogger } from "../../utils/logger.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { trackedTask } from "../../utils/trackedTask.js";

const log = createLogger("knowledge");

const MAX_CHUNKS_PER_DOC = 200;
const SAVE_BATCH_SIZE = 5;
const DELETE_BATCH_SIZE = 5;

export interface IngestResult {
  documentId: string;
  chunkCount: number;
  totalExpected: number;
  filename: string;
  partial: boolean;
  duplicate: boolean;
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string | Array<{ type: string; text?: string }>;
}

// ---------------------------------------------------------------------------
// SHA-256 content hash
// ---------------------------------------------------------------------------

async function sha256Hex(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoded);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Batch helpers
// ---------------------------------------------------------------------------

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<R>,
): Promise<Array<PromiseSettledResult<R>>> {
  const results: Array<PromiseSettledResult<R>> = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const settled = await Promise.allSettled(batch.map(fn));
    results.push(...settled);
  }
  return results;
}

// ---------------------------------------------------------------------------
// Core ingestion
// ---------------------------------------------------------------------------

/**
 * Ingest a document into the knowledge base.
 *
 * @param filename   Original filename (used for chunk prefixes)
 * @param content    Full text content
 * @param source     Source label (e.g. "document", "chat-export")
 * @param conversationId  Optional conversation ID for tagging
 */
export async function ingestDocument(
  filename: string,
  content: string,
  source: string,
  conversationId?: string,
): Promise<IngestResult> {
  const contentHash = await sha256Hex(content);

  // Dedup check
  const existing = findByContentHash(contentHash);
  if (existing) {
    log.info(`Duplicate document detected: ${filename} (matches ${existing.documentName})`);
    return {
      documentId: existing.documentId,
      chunkCount: 0,
      totalExpected: 0,
      filename,
      partial: false,
      duplicate: true,
    };
  }

  // Chunk
  const chunks = chunkDocument(content, filename);

  if (chunks.length > MAX_CHUNKS_PER_DOC) {
    throw new Error(
      `Document "${filename}" produces ${chunks.length} chunks, exceeding the limit of ${MAX_CHUNKS_PER_DOC}. Split the document into smaller parts.`,
    );
  }

  const documentId = crypto.randomUUID();
  const totalExpected = chunks.length;

  // Save chunks to Qdrant in parallel batches
  const saveResults = await runInBatches(chunks, SAVE_BATCH_SIZE, (chunk) => {
    const entry: MemoryEntry = {
      content: chunk.content,
      metadata: {
        type: "documentChunk",
        source,
        conversationId,
        tags: ["knowledge-base"],
        documentId,
        documentName: filename,
        chunkIndex: chunk.chunkIndex,
        chunkCount: totalExpected,
        sectionTitle: chunk.sectionTitle,
      },
    };
    return memoryService.save(entry);
  });

  // Collect successful memory IDs
  const memoryIds: string[] = [];
  let failCount = 0;
  for (const result of saveResults) {
    if (result.status === "fulfilled") {
      memoryIds.push(result.value);
    } else {
      failCount++;
      log.error(`Failed to save chunk: ${result.reason}`);
    }
  }

  const chunkCount = memoryIds.length;
  const partial = failCount > 0;

  if (chunkCount === 0) {
    throw new Error(
      `Failed to save any chunks for "${filename}" — Qdrant or embedding service may be unavailable (${failCount} failures).`,
    );
  }

  // Record in SQLite index
  indexDocument({
    documentId,
    documentName: filename,
    source,
    chunkCount,
    contentHash,
    memoryIds,
    content,
    fileSize: Buffer.byteLength(content, "utf8"),
  });

  log.info(
    `Ingested "${filename}" → ${chunkCount}/${totalExpected} chunks (partial=${partial})`,
  );

  // Fire-and-forget: generate a summary for better semantic search.
  // The summary is saved as a separate memory entry tagged with the document ID.
  trackedTask(generateDocumentSummary(documentId, filename, content, source), "knowledge:document-summary");

  return {
    documentId,
    chunkCount,
    totalExpected,
    filename,
    partial,
    duplicate: false,
  };
}

// ---------------------------------------------------------------------------
// Document summarization (fire-and-forget)
// ---------------------------------------------------------------------------

const DOC_SUMMARY_PROMPT =
  "Summarize this document in 2-3 sentences. " +
  "Include: main topic, key technologies/concepts, and purpose. " +
  "Output only the summary, no preamble.";

/** Max chars of document content to send to the summarizer. */
const DOC_SUMMARY_MAX_INPUT = 2000;

/**
 * Generate a summary for an ingested document and save it as a memory entry.
 * Runs fire-and-forget — never blocks ingestion.
 */
async function generateDocumentSummary(
  documentId: string,
  filename: string,
  content: string,
  source: string,
): Promise<void> {
  // Take the first portion of the document for summarization
  const input = content.length > DOC_SUMMARY_MAX_INPUT
    ? content.slice(0, DOC_SUMMARY_MAX_INPUT) + "\n[... truncated for summary ...]"
    : content;

  const summary = await Promise.race([
    summarizeText(input, DOC_SUMMARY_PROMPT, 128),
    new Promise<null>((r) => setTimeout(() => r(null), 5000)),
  ]);

  if (!summary) return;

  await memoryService.save({
    content: `[Document Summary: ${filename}] ${summary}`,
    metadata: {
      type: "documentChunk",
      isSummary: true,
      source,
      tags: ["knowledge-base", "document-summary"],
      documentId,
      documentName: filename,
      chunkIndex: 0,
      chunkCount: 1,
      timestamp: new Date().toISOString(),
    },
  });

  log.info(`Generated summary for "${filename}": ${summary.slice(0, 80)}...`);
}

// ---------------------------------------------------------------------------
// Chat export
// ---------------------------------------------------------------------------

function extractMessageText(
  content: string | Array<{ type: string; text?: string }>,
): string {
  if (typeof content === "string") return content;
  return content
    .filter((c) => c.type === "text" && c.text)
    .map((c) => c.text!)
    .join("\n");
}

function formatMessagesAsMarkdown(messages: ChatMessage[]): string {
  const lines: string[] = [];
  for (const msg of messages) {
    if (msg.role === "system") continue;
    const header = msg.role === "user" ? "## User" : "## Assistant";
    const text = extractMessageText(msg.content);
    if (text.trim()) {
      lines.push(header);
      lines.push(text.trim());
      lines.push("");
    }
  }
  return lines.join("\n");
}

/**
 * Ingest the last N messages from a conversation as a document.
 */
export async function ingestChatExport(
  conversationId: string,
  messages: ChatMessage[],
  lastN?: number,
): Promise<IngestResult> {
  const msgsToExport = lastN != null ? messages.slice(-lastN) : messages;
  const markdown = formatMessagesAsMarkdown(msgsToExport);

  if (!markdown.trim()) {
    throw new Error("Chat export produced no text content — all messages may be empty or system-only.");
  }

  const date = new Date().toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  const filename = `Chat export \u2014 ${date}`;

  return ingestDocument(filename, markdown, "chat-export", conversationId);
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export function listDocuments(): DocumentSummary[] {
  return listIndexedDocuments();
}

// ---------------------------------------------------------------------------
// Get document content
// ---------------------------------------------------------------------------

export async function getDocumentContent(documentId: string): Promise<{ content: string; documentName: string } | null> {
  const result = getDocumentContentFromIndex(documentId);
  if (!result) return null;

  // Pre-migration documents have empty content in SQLite.
  // Fall back to reassembling from Qdrant chunks.
  if (!result.content) {
    const chunkIds = getChunkMemoryIds(documentId);
    if (chunkIds.length === 0) return result;

    try {
      const points = await memoryService.retrieveByIds(chunkIds);
      const chunks = points
        .map((p) => ({
          index: typeof p.chunkIndex === "number" ? p.chunkIndex : 0,
          text: p.content,
        }))
        .sort((a, b) => a.index - b.index);

      result.content = chunks.map((c) => c.text).join("\n\n");
    } catch (err) {
      log.warn(`Failed to reassemble chunks for ${documentId}: ${getErrorMessage(err)}`);
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Delete document
// ---------------------------------------------------------------------------

export async function deleteDocument(documentId: string): Promise<void> {
  const memoryIds = getChunkMemoryIds(documentId);

  let qdrantFailCount = 0;
  if (memoryIds.length > 0) {
    const deleteResults = await runInBatches(
      memoryIds,
      DELETE_BATCH_SIZE,
      (id) => memoryService.delete(id),
    );

    for (const result of deleteResults) {
      if (result.status === "rejected") {
        qdrantFailCount++;
        log.error(`Failed to delete memory chunk: ${result.reason}`);
      }
    }
  }

  // Always clean up SQLite so the document disappears from the UI.
  // Orphaned Qdrant vectors (if any) are harmless text chunks.
  removeDocument(documentId);

  // Sweep any chunks whose ids weren't tracked in SQLite (notably the
  // LLM-generated document summary, which is fire-and-forget and never
  // appended to the chunk-id index). Idempotent — returns 0 if everything
  // was already cleaned.
  try {
    const sweptCount = await memoryService.deleteByFilter({ documentId });
    if (sweptCount > 0) {
      log.info(`Swept ${sweptCount} untracked chunk(s) for document ${documentId} (likely LLM summaries)`);
    }
  } catch (err) {
    log.warn(`Sweep deleteByFilter for ${documentId} failed (non-fatal): ${(err as Error).message}`);
  }

  if (qdrantFailCount > 0) {
    log.warn(
      `Deleted document ${documentId} from index but ${qdrantFailCount}/${memoryIds.length} ` +
      `Qdrant chunks could not be removed (orphaned).`
    );
  } else {
    log.info(`Deleted document ${documentId} (${memoryIds.length} chunks)`);
  }
}

// ---------------------------------------------------------------------------
// Memory management (pass-through to memoryService with filtering)
// ---------------------------------------------------------------------------

export async function listMemories(): Promise<MemoryEntry[]> {
  // Uses Qdrant-level filter to exclude knowledge-base chunks and session archives.
  // This avoids the old bug where doc chunks filled the 100-slot limit,
  // leaving zero actual memory entries after post-filtering.
  return memoryService.listMemoriesOnly(100);
}

export async function deleteMemory(id: string): Promise<void> {
  return memoryService.delete(id);
}

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

export async function isQdrantAvailable(): Promise<boolean> {
  return memoryService.isAvailable();
}

export async function getEmbeddingInfo(): Promise<{ online: boolean; model: string }> {
  const { isEmbeddingAvailable } = await import("./embeddingService.js");
  const { getEmbeddingProvider } = await import("./lifecycle.js");
  const online = await isEmbeddingAvailable();
  let model: string;
  try {
    model = getEmbeddingProvider().info.model;
  } catch {
    // Subsystem not yet initialized — fall back to env / built-in default.
    model = process.env.EMBEDDING_MODEL ?? "argus-ai/pplx-embed-v1-0.6b:q8_0";
  }
  // Return just the short model name (strip registry prefix)
  const shortName = model.includes("/") ? model.split("/").pop()! : model;
  return { online, model: shortName };
}
