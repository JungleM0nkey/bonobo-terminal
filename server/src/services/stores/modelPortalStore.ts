/**
 * SQLite-backed inventory of installed HF models.
 *
 * One row per installed runnable model bundle. mmproj files and split
 * GGUF parts are attributes of the parent row (NOT separate rows).
 * Keyed on (repo_id, filename).
 */

import { Database } from "bun:sqlite";
import { join } from "path";
import { USER_DATA_DIR } from "../../config/paths.js";
import { createSqliteStore } from "./sqliteStore.js";
import type { InstalledModel, GGUFMetadata } from "../../types/modelPortal.js";

let overridePath: string | null = null;
/** Test-only helper — allows isolating the DB per test. */
export function __setDbPathForTest(path: string): void {
  overridePath = path;
  // Reset the singleton so the next getDb() call uses the new path.
  store.close();
}

const store = createSqliteStore(
  () => overridePath ?? join(USER_DATA_DIR, "model-portal.db"),
  {
    currentVersion: 3,
    migrate(db: Database, fromVersion: number) {
      // ─── v1: installed_models ──────────────────────────────────────
      if (fromVersion < 1) {
        db.run(`
          CREATE TABLE IF NOT EXISTS installed_models (
            repo_id          TEXT NOT NULL,
            filename         TEXT NOT NULL,
            commit_sha       TEXT NOT NULL,
            blob_sha256      TEXT NOT NULL,
            size_bytes       INTEGER NOT NULL,
            model_path       TEXT NOT NULL,
            mmproj_path      TEXT,
            split_parts      TEXT,
            gguf_metadata    TEXT NOT NULL,
            preset_id        TEXT NOT NULL,
            installed_at     INTEGER NOT NULL,
            last_checked_at  INTEGER,
            PRIMARY KEY (repo_id, filename)
          )
        `);
        db.run(
          `CREATE INDEX IF NOT EXISTS idx_installed_models_last_checked
           ON installed_models(last_checked_at)`,
        );
      }

      // ─── v2: remote_providers + remote_models ──────────────────────
      // Owned by remoteModelsStore.ts but co-located here because both
      // stores share the same model-portal.db file (single PRAGMA
      // user_version). Adding tables to a separate store on the same
      // file would race the migration on first open.
      if (fromVersion < 2) {
        db.run(`
          CREATE TABLE IF NOT EXISTS remote_providers (
            provider_id        TEXT PRIMARY KEY,
            display_name       TEXT NOT NULL,
            base_url           TEXT NOT NULL,
            catalog_url        TEXT,
            api_key_env        TEXT NOT NULL,
            strategy           TEXT NOT NULL,
            last_fetched_at    INTEGER,
            last_fetch_error   TEXT
          )
        `);
        db.run(`
          CREATE TABLE IF NOT EXISTS remote_models (
            provider_id                 TEXT NOT NULL,
            model_id                    TEXT NOT NULL,
            display_label               TEXT NOT NULL,
            description                 TEXT,
            context_length              INTEGER,
            max_output_tokens           INTEGER,
            supports_vision             INTEGER NOT NULL DEFAULT 0,
            supports_tools              INTEGER NOT NULL DEFAULT 1,
            supports_thinking           INTEGER NOT NULL DEFAULT 0,
            pricing_input_per_million   REAL,
            pricing_output_per_million  REAL,
            tier                        TEXT,
            deprecated                  INTEGER NOT NULL DEFAULT 0,
            replaced_by                 TEXT,
            capability_source           TEXT NOT NULL,
            raw_metadata                TEXT NOT NULL,
            enabled                     INTEGER NOT NULL DEFAULT 0,
            preset_id                   TEXT,
            enabled_at                  INTEGER,
            first_seen_at               INTEGER NOT NULL,
            last_seen_at                INTEGER NOT NULL,
            PRIMARY KEY (provider_id, model_id),
            FOREIGN KEY (provider_id) REFERENCES remote_providers(provider_id)
              ON DELETE CASCADE
          )
        `);
        db.run(
          `CREATE INDEX IF NOT EXISTS idx_remote_models_enabled
           ON remote_models(enabled) WHERE enabled = 1`,
        );
      }

      // ─── v3: remote_providers.docs_url ─────────────────────────────
      // Public-docs URL surfaced as an outbound link in the Remote tab
      // provider header. Backfill is driven by `ensureProvidersSeeded`
      // re-running its INSERT...ON CONFLICT against PROVIDER_REGISTRATIONS.
      if (fromVersion < 3) {
        db.run(`ALTER TABLE remote_providers ADD COLUMN docs_url TEXT`);
      }
    },
    // Cascade deletes (remote_models.provider_id → remote_providers) require
    // foreign_keys=ON; SQLite defaults to off. Set on every connection.
    onReady(db: Database) {
      db.run("PRAGMA foreign_keys=ON");
    },
  },
);

/**
 * Shared SQLite handle for `model-portal.db`.
 *
 * Exposed so sibling stores (e.g. `remoteModelsStore.ts`) can perform CRUD
 * against the same file without opening a second `createSqliteStore`. The
 * underlying singleton is owned exclusively by this module — sibling stores
 * MUST NOT call `db.close()` directly; instead use `closeModelPortalStore`
 * (or the test-only `__setDbPathForTest`).
 */
export const getModelPortalDb = store.getDb;

const { getDb } = store;
export const closeModelPortalStore = store.close;

interface Row {
  repo_id: string;
  filename: string;
  commit_sha: string;
  blob_sha256: string;
  size_bytes: number;
  model_path: string;
  mmproj_path: string | null;
  split_parts: string | null;
  gguf_metadata: string;
  preset_id: string;
  installed_at: number;
  last_checked_at: number | null;
}

function rowToModel(r: Row): InstalledModel {
  return {
    repoId: r.repo_id,
    filename: r.filename,
    commitSha: r.commit_sha,
    blobSha256: r.blob_sha256,
    sizeBytes: r.size_bytes,
    modelPath: r.model_path,
    mmprojPath: r.mmproj_path,
    splitParts: r.split_parts ? (JSON.parse(r.split_parts) as string[]) : null,
    ggufMetadata: JSON.parse(r.gguf_metadata) as GGUFMetadata,
    presetId: r.preset_id,
    installedAt: r.installed_at,
    lastCheckedAt: r.last_checked_at,
  };
}

export function upsertInstalledModel(m: InstalledModel): void {
  getDb().run(
    `INSERT INTO installed_models
      (repo_id, filename, commit_sha, blob_sha256, size_bytes, model_path,
       mmproj_path, split_parts, gguf_metadata, preset_id, installed_at, last_checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     /* installed_at and preset_id are preserved on conflict — the preset is
        created once at install time; re-installs must not rotate it, or the
        entry in hf-presets.json would orphan. */
     ON CONFLICT(repo_id, filename) DO UPDATE SET
       commit_sha = excluded.commit_sha,
       blob_sha256 = excluded.blob_sha256,
       size_bytes = excluded.size_bytes,
       model_path = excluded.model_path,
       mmproj_path = excluded.mmproj_path,
       split_parts = excluded.split_parts,
       gguf_metadata = excluded.gguf_metadata,
       last_checked_at = excluded.last_checked_at`,
    [
      m.repoId, m.filename, m.commitSha, m.blobSha256, m.sizeBytes, m.modelPath,
      m.mmprojPath, m.splitParts ? JSON.stringify(m.splitParts) : null,
      JSON.stringify(m.ggufMetadata), m.presetId, m.installedAt, m.lastCheckedAt,
    ],
  );
}

export function listInstalledModels(): InstalledModel[] {
  const rows = getDb()
    .query("SELECT * FROM installed_models ORDER BY installed_at DESC")
    .all() as Row[];
  return rows.map(rowToModel);
}

export function getInstalledModel(repoId: string, filename: string): InstalledModel | null {
  const row = getDb()
    .query("SELECT * FROM installed_models WHERE repo_id = ? AND filename = ?")
    .get(repoId, filename) as Row | null;
  return row ? rowToModel(row) : null;
}

export function deleteInstalledModel(repoId: string, filename: string): void {
  getDb().run("DELETE FROM installed_models WHERE repo_id = ? AND filename = ?", [
    repoId, filename,
  ]);
}

export function touchLastChecked(repoId: string, timestamp: number): void {
  /**
   * Stamp last_checked_at for **every** row belonging to this repo.
   *
   * Deliberately per-repo (not per-file) because HF's `GET /api/models/:id`
   * returns one commit sha + siblings list that covers every file — so a
   * single network call freshens the whole repo at once. The 1h debounce
   * in update-checker (Task 13) keys on repoId for the same reason.
   */
  getDb().run(
    "UPDATE installed_models SET last_checked_at = ? WHERE repo_id = ?",
    [timestamp, repoId],
  );
}
