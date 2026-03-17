/**
 * FTS5-backed tool result store using bun:sqlite.
 *
 * Indexes full tool results so that:
 * 1. Intent-driven filtering can return only relevant sections (Phase 3)
 * 2. The LLM can search past results via search_tool_results tool (Phase 4)
 *
 * Uses BM25 ranking with porter stemming for lexical relevance.
 * Per-conversation scoping prevents cross-session pollution.
 * Automatic 7-day TTL cleanup on startup.
 */

import { Database } from "bun:sqlite";
import { join } from "path";

const DB_PATH = join(process.env.HOME ?? "/tmp", ".bonobo-terminal", "tool-results.db");
const TTL_DAYS = 7;

/** Minimum content size (chars) to bother indexing — small results don't benefit. */
const MIN_INDEX_SIZE = 500;

/** Maximum chunk size for FTS5 indexing — keeps BM25 scores meaningful. */
const MAX_CHUNK_CHARS = 2000;

interface SearchResult {
  source_label: string;
  snippet: string;
  score: number;
}

let db: Database | null = null;

function getDb(): Database {
  if (db) return db;

  // Ensure parent directory exists
  const dir = join(process.env.HOME ?? "/tmp", ".bonobo-terminal");
  try {
    Bun.spawnSync({ cmd: ["mkdir", "-p", dir] });
  } catch {
    // Directory may already exist
  }

  db = new Database(DB_PATH);
  db.run("PRAGMA journal_mode=WAL");
  db.run("PRAGMA synchronous=NORMAL");

  // Schema migration via user_version
  const version = db.query("PRAGMA user_version").get() as { user_version: number };

  if (version.user_version < 1) {
    db.run(`
      CREATE TABLE IF NOT EXISTS tool_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        source_label TEXT NOT NULL,
        chunk_index INTEGER NOT NULL DEFAULT 0,
        timestamp INTEGER NOT NULL
      )
    `);
    db.run(`
      CREATE VIRTUAL TABLE IF NOT EXISTS tool_results_fts
      USING fts5(content, tokenize="porter unicode61", content_rowid="id")
    `);
    db.run("CREATE INDEX IF NOT EXISTS idx_tr_conv ON tool_results(conversation_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_tr_ts ON tool_results(timestamp)");
    db.run("PRAGMA user_version = 1");
  }

  // TTL cleanup — delete entries older than 7 days
  const cutoff = Date.now() - TTL_DAYS * 24 * 60 * 60 * 1000;
  const oldRows = db.query("SELECT id FROM tool_results WHERE timestamp < ?").all(cutoff) as { id: number }[];
  if (oldRows.length > 0) {
    const ids = oldRows.map((r) => r.id);
    // Delete from FTS first (content table), then metadata
    for (const id of ids) {
      db.run("DELETE FROM tool_results_fts WHERE rowid = ?", [id]);
    }
    db.run(`DELETE FROM tool_results WHERE timestamp < ?`, [cutoff]);
  }

  return db;
}

/**
 * Close the SQLite database handle. Called during graceful shutdown.
 */
export function closeToolResultStore(): void {
  if (db) {
    db.close();
    db = null;
  }
}

/**
 * Split content into chunks by markdown headers, then by paragraphs for large sections.
 */
function chunkContent(content: string): string[] {
  // Split by H2/H3 headers
  const sections = content.split(/\n(?=#{2,3}\s)/);
  const chunks: string[] = [];

  for (const section of sections) {
    if (section.length <= MAX_CHUNK_CHARS) {
      if (section.trim()) chunks.push(section.trim());
    } else {
      // Further split by paragraph boundaries
      const paragraphs = section.split(/\n\n+/);
      let current = "";
      for (const para of paragraphs) {
        if (current.length + para.length + 2 > MAX_CHUNK_CHARS && current) {
          chunks.push(current.trim());
          current = para;
        } else {
          current += (current ? "\n\n" : "") + para;
        }
      }
      if (current.trim()) chunks.push(current.trim());
    }
  }

  return chunks.length > 0 ? chunks : [content.slice(0, MAX_CHUNK_CHARS)];
}

/**
 * Index a tool result into the FTS5 store.
 * Content is chunked for better BM25 scoring.
 */
export function indexToolResult(
  conversationId: string,
  toolName: string,
  sourceLabel: string,
  content: string,
): void {
  if (content.length < MIN_INDEX_SIZE) return;

  const database = getDb();
  const now = Date.now();
  const chunks = chunkContent(content);

  const insertMeta = database.prepare(
    "INSERT INTO tool_results (conversation_id, tool_name, source_label, chunk_index, timestamp) VALUES (?, ?, ?, ?, ?)"
  );
  const insertFts = database.prepare(
    "INSERT INTO tool_results_fts (rowid, content) VALUES (?, ?)"
  );

  const tx = database.transaction(() => {
    for (let i = 0; i < chunks.length; i++) {
      insertMeta.run(conversationId, toolName, sourceLabel, i, now);
      const rowId = database.query("SELECT last_insert_rowid() as id").get() as { id: number };
      insertFts.run(rowId.id, chunks[i]);
    }
  });
  tx();
}

/**
 * Search indexed tool results using FTS5 BM25 ranking.
 * Returns matching chunks with source labels and relevance scores.
 */
export function searchToolResults(
  query: string,
  conversationId?: string,
  limit: number = 5,
): SearchResult[] {
  const database = getDb();

  // Escape FTS5 special characters and build OR query from words
  const words = query.split(/\s+/).filter((w) => w.length >= 2);
  if (words.length === 0) return [];
  const ftsQuery = words.map((w) => `"${w.replace(/"/g, "")}"`).join(" OR ");

  let sql: string;
  let params: (string | number)[];

  if (conversationId) {
    sql = `
      SELECT tr.source_label, f.content AS snippet, bm25(tool_results_fts) AS score
      FROM tool_results_fts f
      JOIN tool_results tr ON tr.id = f.rowid
      WHERE tool_results_fts MATCH ?
        AND tr.conversation_id = ?
      ORDER BY bm25(tool_results_fts)
      LIMIT ?
    `;
    params = [ftsQuery, conversationId, limit];
  } else {
    sql = `
      SELECT tr.source_label, f.content AS snippet, bm25(tool_results_fts) AS score
      FROM tool_results_fts f
      JOIN tool_results tr ON tr.id = f.rowid
      WHERE tool_results_fts MATCH ?
      ORDER BY bm25(tool_results_fts)
      LIMIT ?
    `;
    params = [ftsQuery, limit];
  }

  try {
    return database.query(sql).all(...params) as SearchResult[];
  } catch {
    // FTS5 query syntax errors — fail gracefully
    return [];
  }
}

/**
 * Intent-driven filtering: index content and return only the chunks
 * most relevant to the given query. Used by web tools when content
 * exceeds the normal truncation threshold.
 *
 * @returns Filtered content string with top-matching sections, or null if indexing failed.
 */
export function filterByIntent(
  conversationId: string,
  toolName: string,
  sourceLabel: string,
  content: string,
  query: string,
  maxChars: number = 6000,
): string | null {
  if (!query || content.length < MIN_INDEX_SIZE) return null;

  // Index the full content
  indexToolResult(conversationId, toolName, sourceLabel, content);

  // Search the just-indexed content for relevant chunks
  const words = query.split(/\s+/).filter((w) => w.length >= 2);
  if (words.length === 0) return null;

  const database = getDb();
  const ftsQuery = words.map((w) => `"${w.replace(/"/g, "")}"`).join(" OR ");

  try {
    const results = database.query(`
      SELECT f.content AS snippet, bm25(tool_results_fts) AS score
      FROM tool_results_fts f
      JOIN tool_results tr ON tr.id = f.rowid
      WHERE tool_results_fts MATCH ?
        AND tr.conversation_id = ?
        AND tr.source_label = ?
      ORDER BY bm25(tool_results_fts)
      LIMIT 10
    `).all(ftsQuery, conversationId, sourceLabel) as { snippet: string; score: number }[];

    if (results.length === 0) return null;

    // Assemble filtered output up to maxChars
    const parts: string[] = [];
    let totalChars = 0;

    for (const r of results) {
      if (totalChars + r.snippet.length + 10 > maxChars) break;
      parts.push(r.snippet);
      totalChars += r.snippet.length + 4; // +4 for separator
    }

    if (parts.length === 0) return null;

    const filtered = parts.join("\n\n---\n\n");
    const notice = `[Filtered ${parts.length} relevant sections from ${(content.length / 1024).toFixed(1)}KB of content]`;
    return `${notice}\n\n${filtered}`;
  } catch {
    return null;
  }
}
