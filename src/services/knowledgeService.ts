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
  timestamp: string;
}

export interface MemorySummary {
  id: string;
  content: string;
  source: string;
  tags: string[];
  timestamp: string;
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
  if (!response.ok) return [];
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
  if (!response.ok) return [];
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
