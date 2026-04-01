/**
 * Shared SQLite store factory for bun:sqlite.
 *
 * Eliminates duplicated bootstrap code (lazy singleton, WAL pragmas,
 * user_version migration, directory creation, close handle) across
 * speedTestDb, toolResultStore, and knowledgeIndex.
 */

import { Database } from "bun:sqlite";
import { mkdirSync } from "fs";
import { dirname } from "path";

export interface SqliteStoreOpts {
  /** Current schema version (user_version PRAGMA). */
  currentVersion: number;
  /** Called when the on-disk version is below currentVersion. */
  migrate: (db: Database, fromVersion: number) => void;
  /** Optional hook that runs once after the database is opened and migrated. */
  onReady?: (db: Database) => void;
}

export interface SqliteStore {
  getDb: () => Database;
  close: () => void;
}

export function createSqliteStore(
  dbPath: string | (() => string),
  opts: SqliteStoreOpts,
): SqliteStore {
  let db: Database | null = null;

  function getDb(): Database {
    if (db) return db;

    const resolvedPath = typeof dbPath === "function" ? dbPath() : dbPath;
    mkdirSync(dirname(resolvedPath), { recursive: true });

    db = new Database(resolvedPath);
    db.run("PRAGMA journal_mode=WAL");
    db.run("PRAGMA synchronous=NORMAL");

    const { user_version } = db.query("PRAGMA user_version").get() as {
      user_version: number;
    };

    if (user_version < opts.currentVersion) {
      opts.migrate(db, user_version);
      db.run(`PRAGMA user_version=${opts.currentVersion}`);
    }

    if (opts.onReady) {
      opts.onReady(db);
    }

    return db;
  }

  function close(): void {
    if (db) {
      db.close();
      db = null;
    }
  }

  return { getDb, close };
}
