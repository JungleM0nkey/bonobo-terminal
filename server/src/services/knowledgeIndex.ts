import { Database } from "bun:sqlite";
import { join, dirname } from "path";
import { mkdirSync } from "fs";

function getDbPath(): string {
  return process.env.KNOWLEDGE_INDEX_PATH
    ?? join(process.env.HOME ?? "/tmp", ".bonobo-terminal", "knowledge-index.db");
}

export interface DocumentSummary {
  documentId: string;
  documentName: string;
  source: string;
  chunkCount: number;
  fileSize: number;
  timestamp: string;
}

let db: Database | null = null;

function getDb(): Database {
  if (db) return db;

  const DB_PATH = getDbPath();
  const dir = dirname(DB_PATH);
  try { mkdirSync(dir, { recursive: true }); } catch {}

  db = new Database(DB_PATH);
  db.run("PRAGMA journal_mode=WAL");
  db.run("PRAGMA synchronous=NORMAL");

  const version = db.query("PRAGMA user_version").get() as { user_version: number };

  if (version.user_version < 1) {
    db.run(`
      CREATE TABLE IF NOT EXISTS documents (
        document_id TEXT PRIMARY KEY,
        document_name TEXT NOT NULL,
        source TEXT NOT NULL,
        chunk_count INTEGER NOT NULL,
        content_hash TEXT,
        timestamp INTEGER NOT NULL
      )
    `);
    db.run(`
      CREATE TABLE IF NOT EXISTS document_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL,
        memory_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL
      )
    `);
    db.run("CREATE INDEX IF NOT EXISTS idx_dc_doc ON document_chunks(document_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_docs_hash ON documents(content_hash)");
    db.run("PRAGMA user_version = 1");
  }

  // Migration: add content and file_size columns (added for Knowledge Base redesign)
  const columns = db.query("PRAGMA table_info(documents)").all() as Array<{ name: string }>;
  const columnNames = new Set(columns.map((c) => c.name));

  if (!columnNames.has("content")) {
    db.run("ALTER TABLE documents ADD COLUMN content TEXT DEFAULT ''");
  }
  if (!columnNames.has("file_size")) {
    db.run("ALTER TABLE documents ADD COLUMN file_size INTEGER DEFAULT 0");
  }

  return db;
}

export function closeKnowledgeIndex(): void {
  if (db) { db.close(); db = null; }
}

export function indexDocument(doc: {
  documentId: string;
  documentName: string;
  source: string;
  chunkCount: number;
  contentHash: string;
  memoryIds: string[];
  content: string;
  fileSize: number;
}): void {
  const database = getDb();
  const tx = database.transaction(() => {
    database.run(
      "INSERT INTO documents (document_id, document_name, source, chunk_count, content_hash, timestamp, content, file_size) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [doc.documentId, doc.documentName, doc.source, doc.chunkCount, doc.contentHash, Date.now(), doc.content, doc.fileSize],
    );
    const insert = database.prepare(
      "INSERT INTO document_chunks (document_id, memory_id, chunk_index) VALUES (?, ?, ?)",
    );
    for (let i = 0; i < doc.memoryIds.length; i++) {
      insert.run(doc.documentId, doc.memoryIds[i], i);
    }
  });
  tx();
}

export function listIndexedDocuments(): DocumentSummary[] {
  const database = getDb();
  const rows = database.query(
    "SELECT document_id, document_name, source, chunk_count, file_size, timestamp FROM documents ORDER BY timestamp DESC",
  ).all() as Array<{ document_id: string; document_name: string; source: string; chunk_count: number; file_size: number; timestamp: number }>;

  return rows.map((r) => ({
    documentId: r.document_id,
    documentName: r.document_name,
    source: r.source,
    chunkCount: r.chunk_count,
    fileSize: r.file_size ?? 0,
    timestamp: new Date(r.timestamp).toISOString(),
  }));
}

export function getChunkMemoryIds(documentId: string): string[] {
  const database = getDb();
  const rows = database.query(
    "SELECT memory_id FROM document_chunks WHERE document_id = ? ORDER BY chunk_index",
  ).all(documentId) as Array<{ memory_id: string }>;
  return rows.map((r) => r.memory_id);
}

export function removeDocument(documentId: string): void {
  const database = getDb();
  const tx = database.transaction(() => {
    database.run("DELETE FROM document_chunks WHERE document_id = ?", [documentId]);
    database.run("DELETE FROM documents WHERE document_id = ?", [documentId]);
  });
  tx();
}

export function findByContentHash(hash: string): { documentId: string; documentName: string } | null {
  const database = getDb();
  const row = database.query(
    "SELECT document_id, document_name FROM documents WHERE content_hash = ? LIMIT 1",
  ).get(hash) as { document_id: string; document_name: string } | null;
  return row ? { documentId: row.document_id, documentName: row.document_name } : null;
}

export function getDocumentContent(documentId: string): { content: string; documentName: string } | null {
  const database = getDb();
  const row = database.query(
    "SELECT content, document_name FROM documents WHERE document_id = ?",
  ).get(documentId) as { content: string; document_name: string } | null;
  return row ? { content: row.content, documentName: row.document_name } : null;
}
