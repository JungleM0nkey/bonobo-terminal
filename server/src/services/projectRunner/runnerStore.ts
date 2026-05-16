import { createSqliteStore } from "../stores/sqliteStore.js";

// ---------------------------------------------------------------------------
// Inline ULID generator — avoids adding an external dependency.
// Format: 26 Crockford base32 chars (10 timestamp + 16 random).
// ---------------------------------------------------------------------------
const ENCODING = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function ulid(): string {
  const now = Date.now();
  // 10 timestamp chars (48-bit ms, big-endian base32)
  let t = now;
  let ts = "";
  for (let i = 0; i < 10; i++) {
    ts = ENCODING[t & 0x1f] + ts;
    t = Math.floor(t / 32);
  }
  // 16 random chars (80 random bits)
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let rs = "";
  // Pack 10 bytes → 16 base32 chars (80 bits / 5 = 16)
  const buf =
    (BigInt(bytes[0]) << 72n) |
    (BigInt(bytes[1]) << 64n) |
    (BigInt(bytes[2]) << 56n) |
    (BigInt(bytes[3]) << 48n) |
    (BigInt(bytes[4]) << 40n) |
    (BigInt(bytes[5]) << 32n) |
    (BigInt(bytes[6]) << 24n) |
    (BigInt(bytes[7]) << 16n) |
    (BigInt(bytes[8]) << 8n) |
    BigInt(bytes[9]);
  let b = buf;
  for (let i = 0; i < 16; i++) {
    rs = ENCODING[Number(b & 0x1fn)] + rs;
    b >>= 5n;
  }
  return ts + rs;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RunConfig {
  id: string;
  projectId: string;
  name: string;
  command: string;
  framework?: "bun" | "npm" | "pnpm" | "flask" | "fastapi" | "django" | "other";
  preferredPort?: number;
  env: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

export interface RunnerStore {
  createConfig: (input: Omit<RunConfig, "id" | "createdAt" | "updatedAt">) => RunConfig;
  listForProject: (projectId: string) => RunConfig[];
  getConfig: (id: string) => RunConfig | null;
  updateConfig: (
    id: string,
    patch: Partial<Pick<RunConfig, "name" | "command" | "framework" | "preferredPort" | "env">>,
  ) => RunConfig | null;
  deleteConfig: (id: string) => void;
  deleteAllForProject: (projectId: string) => void;
  close: () => void;
}

// ---------------------------------------------------------------------------
// Internal row shape (matches SQLite column names)
// ---------------------------------------------------------------------------

interface Row {
  id: string;
  project_id: string;
  name: string;
  command: string;
  framework: string | null;
  preferred_port: number | null;
  env_json: string;
  created_at: number;
  updated_at: number;
}

function rowToConfig(r: Row): RunConfig {
  return {
    id: r.id,
    projectId: r.project_id,
    name: r.name,
    command: r.command,
    framework: (r.framework ?? undefined) as RunConfig["framework"],
    preferredPort: r.preferred_port ?? undefined,
    env: JSON.parse(r.env_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createRunnerStore(dbPath: string): RunnerStore {
  const { getDb, close } = createSqliteStore(dbPath, {
    currentVersion: 1,
    migrate(db) {
      db.run(`CREATE TABLE IF NOT EXISTS run_configs (
        id           TEXT    PRIMARY KEY,
        project_id   TEXT    NOT NULL,
        name         TEXT    NOT NULL,
        command      TEXT    NOT NULL,
        framework    TEXT,
        preferred_port INTEGER,
        env_json     TEXT    NOT NULL DEFAULT '{}',
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      )`);
      db.run(
        `CREATE INDEX IF NOT EXISTS idx_run_configs_project ON run_configs(project_id)`,
      );
    },
  });

  return {
    createConfig(input) {
      const now = Date.now();
      const row: Row = {
        id: ulid(),
        project_id: input.projectId,
        name: input.name,
        command: input.command,
        framework: input.framework ?? null,
        preferred_port: input.preferredPort ?? null,
        env_json: JSON.stringify(input.env ?? {}),
        created_at: now,
        updated_at: now,
      };
      getDb().run(
        `INSERT INTO run_configs
           (id, project_id, name, command, framework, preferred_port, env_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.id, row.project_id, row.name, row.command,
          row.framework, row.preferred_port, row.env_json,
          row.created_at, row.updated_at,
        ],
      );
      return rowToConfig(row);
    },

    listForProject(projectId) {
      return (
        getDb()
          .query(`SELECT * FROM run_configs WHERE project_id = ? ORDER BY created_at ASC`)
          .all(projectId) as Row[]
      ).map(rowToConfig);
    },

    getConfig(id) {
      const r = getDb()
        .query(`SELECT * FROM run_configs WHERE id = ?`)
        .get(id) as Row | null;
      return r ? rowToConfig(r) : null;
    },

    updateConfig(id, patch) {
      const existing = this.getConfig(id);
      if (!existing) return null;
      const merged: RunConfig = { ...existing, ...patch, updatedAt: Date.now() };
      // `{ ...existing, ...patch }` propagates `patch.env === undefined` and
      // would otherwise null-out the env_json column. Fall back to the
      // existing env when the patch omits it.
      merged.env = patch.env ?? existing.env;
      getDb().run(
        `UPDATE run_configs
         SET name=?, command=?, framework=?, preferred_port=?, env_json=?, updated_at=?
         WHERE id=?`,
        [
          merged.name,
          merged.command,
          merged.framework ?? null,
          merged.preferredPort ?? null,
          JSON.stringify(merged.env),
          merged.updatedAt,
          id,
        ],
      );
      return merged;
    },

    deleteConfig(id) {
      getDb().run(`DELETE FROM run_configs WHERE id=?`, [id]);
    },

    deleteAllForProject(projectId) {
      getDb().run(`DELETE FROM run_configs WHERE project_id=?`, [projectId]);
    },

    close,
  };
}
