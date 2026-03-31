import { apiFetch } from "./api";

export interface IngestResult {
  documentId: string;
  chunkCount: number;
  totalExpected: number;
  filename: string;
  partial: boolean;
  duplicate: boolean;
}

export interface DocumentSummary {
  documentId: string;
  documentName: string;
  source: string;
  chunkCount: number;
  fileSize: number;
  timestamp: string;
}

export interface MemorySummary {
  id: string;
  content: string;
  metadata?: {
    source?: string;
    tags?: string[];
    timestamp?: string;
    [key: string]: unknown;
  };
}

export async function uploadDocument(file: File): Promise<IngestResult> {
  const formData = new FormData();
  formData.append("file", file);

  const response = await apiFetch("/api/knowledge/ingest", {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(data.error ?? `Upload failed: ${response.status}`);
  }

  return response.json();
}

export async function exportChat(
  conversationId: string,
  messages: Array<{ role: string; content: string }>,
  lastN?: number,
): Promise<IngestResult> {
  const response = await apiFetch("/api/knowledge/ingest-chat", {
    method: "POST",
    body: JSON.stringify({ conversationId, messages, lastN }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(data.error ?? `Export failed: ${response.status}`);
  }

  return response.json();
}

export async function fetchDocuments(): Promise<DocumentSummary[]> {
  const response = await apiFetch("/api/knowledge/documents");
  if (!response.ok) throw new Error(`Failed to load documents: ${response.status}`);
  return response.json();
}

export async function fetchDocumentContent(documentId: string): Promise<{ content: string; documentName: string }> {
  const response = await apiFetch(`/api/knowledge/documents/${encodeURIComponent(documentId)}/content`);
  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(data.error ?? `Failed to load content: ${response.status}`);
  }
  return response.json();
}

export async function deleteDocument(documentId: string): Promise<void> {
  const response = await apiFetch(`/api/knowledge/documents/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(data.error ?? `Delete failed: ${response.status}`);
  }
}

export async function fetchMemories(): Promise<MemorySummary[]> {
  const response = await apiFetch("/api/knowledge/memories");
  if (!response.ok) throw new Error(`Failed to load memories: ${response.status}`);
  return response.json();
}

export async function deleteMemory(id: string): Promise<void> {
  const response = await apiFetch(`/api/knowledge/memories/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(data.error ?? `Delete failed: ${response.status}`);
  }
}

export interface KbQdrantStats {
  collectionName: string;
  host: string;
  pointCount: number;
  segmentCount: number;
  vectorSize: number;
  distance: string;
  diskUsageBytes: number;
}

export interface KbEmbeddingStats {
  model: string;
  host: string;
  dimensions: number;
  quantization: string | null;
  parameterSize: string | null;
  family: string | null;
  cache: { size: number; maxSize: number; hits: number; misses: number; hitRate: number };
}

export interface KbStatus {
  qdrant: boolean;
  embedding: { online: boolean; model: string };
  qdrantStats?: KbQdrantStats;
  embeddingStats?: KbEmbeddingStats;
}

export async function fetchKbStatus(): Promise<KbStatus> {
  const response = await apiFetch("/api/knowledge/status");
  if (!response.ok) return { qdrant: false, embedding: { online: false, model: "" } };
  return response.json();
}
