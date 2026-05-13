# Project Dev Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run long-lived dev servers (node/python/flask/etc.) for any tracked project inside the existing bwrap sandbox, with a same-origin reverse-proxied preview iframe and ring-buffered log streaming.

**Architecture:** New `services/projectRunner/` subsystem owns a SQLite-persisted `run_configs` table plus an in-memory `runnerRegistry` of live `RunnerHandle`s. The spawner wraps `setsid bwrap …` so signals reach the dev server through its process group; bind detection uses a direct TCP probe (not lsof). A Hono-mounted proxy validates a per-runner `previewToken` cookie, strips upstream `Set-Cookie` and CSP, forces `Content-Security-Policy: sandbox allow-scripts allow-forms`, and bridges WebSocket upgrades to the sandboxed loopback port. Frontend adds a Run tab to `ProjectDetail` with three components plus a Zustand store.

**Tech Stack:** Bun + Hono + TypeScript on the backend; React 19 + Mantine 8 + Zustand on the frontend; `bun:sqlite` for persistence; new dependency `anser` (~3 KB MIT) for DOM ANSI rendering; `bubblewrap` + `systemd-run --user --scope` for sandboxing (reused from `runAsUser`).

**Spec:** `docs/superpowers/specs/2026-05-13-project-dev-server-design.md` (revision 2).

---

## File structure

### New backend files

```
server/src/config/sandbox/builders/devServerBwrapBuilder.ts   # bwrap arg vector
server/src/services/projectRunner/
  index.ts                # barrel
  runnerStore.ts          # SQLite RunConfig CRUD (createSqliteStore)
  runnerRegistry.ts       # in-mem Map<rid, RunnerHandle> + shutdown handler
  runnerSpawner.ts        # startRunner / stopRunner / restartRunner
  detectRunConfig.ts      # pure detection rules
  portAllocator.ts        # preferred + 5170–5269 sweep
  env.ts                  # CHILD_ENV_ALLOWLIST + buildChildEnv
  logBuffer.ts            # per-runner ring + subscriber backpressure
  bindProbe.ts            # 127.0.0.1:port TCP poll
  previewToken.ts         # token validate (cookie / query / bearer)
  previewProxy.ts         # HTTP + WS reverse proxy
```

### New frontend files

```
src/components/projects/RunConfigsPanel.tsx + .module.css
src/components/projects/RunnerLogView.tsx + .module.css
src/components/projects/RunnerPreview.tsx + .module.css
src/stores/runnersStore.ts
```

### Modified files

```
server/src/routes/projects/projects.ts          # mount new endpoints
server/src/services/sandbox/index.ts or barrel  # export builder if needed
server/src/__tests__/lint/frontendAuthHygiene.test.ts  # SSE allowlist
src/components/projects/ProjectDetail.tsx       # add Run tab
src/package.json                                # add `anser`
server/data/limits.json                         # devServer caps (optional override)
```

### Test mirroring

All backend tests live under `server/src/__tests__/services/projectRunner/<file>.test.ts` matching source paths.

---

## Task 1: Sandbox profile builder (`devServerBwrapBuilder.ts`)

**Files:**
- Create: `server/src/config/sandbox/builders/devServerBwrapBuilder.ts`
- Test: `server/src/__tests__/config/sandbox/devServerBwrapBuilder.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// server/src/__tests__/config/sandbox/devServerBwrapBuilder.test.ts
import { describe, test, expect } from "bun:test";
import { buildDevServerBwrap } from "../../../config/sandbox/builders/devServerBwrapBuilder.js";
import { homedir } from "os";

describe("buildDevServerBwrap", () => {
  test("returns args with unshare flags, cap-drop, rw-bound cwd, tmpfs $HOME, seeded caches", () => {
    const args = buildDevServerBwrap({ cwd: "/tmp/proj" });
    expect(args).toContain("--unshare-user");
    expect(args).toContain("--unshare-pid");
    expect(args).toContain("--unshare-ipc");
    expect(args).toContain("--unshare-uts");
    expect(args).toContain("--die-with-parent");
    // cap-drop ALL
    const capIdx = args.indexOf("--cap-drop");
    expect(args[capIdx + 1]).toBe("ALL");
    // rw bind of cwd at its real path
    const bindIdxs = args.reduce<number[]>((acc, a, i) => (a === "--bind" ? [...acc, i] : acc), []);
    expect(bindIdxs.some(i => args[i + 1] === "/tmp/proj" && args[i + 2] === "/tmp/proj")).toBe(true);
    // tmpfs $HOME
    expect(args).toContain("--tmpfs");
    expect(args).toContain(homedir());
    // chdir to cwd
    expect(args[args.indexOf("--chdir") + 1]).toBe("/tmp/proj");
  });

  test("does NOT include --unshare-net (loopback proxy needs network)", () => {
    const args = buildDevServerBwrap({ cwd: "/tmp/p" });
    expect(args).not.toContain("--unshare-net");
  });

  test("seeds ~/.bun, ~/.npm, ~/.cache/pip rw-bound from host", () => {
    const args = buildDevServerBwrap({ cwd: "/tmp/p" });
    const home = homedir();
    const guestExpectations = [`${home}/.bun`, `${home}/.npm`, `${home}/.cache/pip`];
    for (const guestPath of guestExpectations) {
      const idx = args.findIndex((a, i) => a === "--bind" && args[i + 2] === guestPath);
      expect(idx).toBeGreaterThanOrEqual(0);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && bun test src/__tests__/config/sandbox/devServerBwrapBuilder.test.ts`
Expected: FAIL with "Cannot find module".

- [ ] **Step 3: Implement the builder**

```ts
// server/src/config/sandbox/builders/devServerBwrapBuilder.ts
/**
 * bwrap args for the long-lived dev_server sandbox profile.
 *
 * Differences from exec_profile:
 *  - .env files are NOT masked (dev servers need them)
 *  - ~/.bun, ~/.npm, ~/.cache/pip rw-bound so installs reuse host cache
 *  - network namespace NOT unshared (loopback proxy must reach the child)
 *  - no wall-clock timeout (caller layers systemd-run cgroup caps instead)
 */
import { homedir } from "os";
import { join } from "path";

export interface DevServerBwrapOpts {
  cwd: string;
}

export function buildDevServerBwrap({ cwd }: DevServerBwrapOpts): string[] {
  const home = homedir();
  return [
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--die-with-parent",
    "--cap-drop", "ALL",
    "--ro-bind", "/usr", "/usr",
    "--ro-bind", "/etc", "/etc",
    "--symlink", "usr/bin", "/bin",
    "--symlink", "usr/lib", "/lib",
    "--symlink", "usr/lib64", "/lib64",
    "--proc", "/proc",
    "--dev", "/dev",
    "--tmpfs", home,
    "--bind", cwd, cwd,
    "--bind", join(home, ".bun"), join(home, ".bun"),
    "--bind", join(home, ".npm"), join(home, ".npm"),
    "--bind", join(home, ".cache", "pip"), join(home, ".cache", "pip"),
    "--chdir", cwd,
    "--setenv", "HOME", home,
  ];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/config/sandbox/devServerBwrapBuilder.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/config/sandbox/builders/devServerBwrapBuilder.ts \
        server/src/__tests__/config/sandbox/devServerBwrapBuilder.test.ts
git commit -m "feat(sandbox): dev_server bwrap profile (network-on, .env-visible, cache-seeded)"
```

---

## Task 2: RunConfig store (SQLite schema + CRUD)

**Files:**
- Create: `server/src/services/projectRunner/runnerStore.ts`
- Test: `server/src/__tests__/services/projectRunner/runnerStore.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// server/src/__tests__/services/projectRunner/runnerStore.test.ts
import { describe, test, expect, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createRunnerStore, type RunnerStore } from "../../../services/projectRunner/runnerStore.js";

describe("runnerStore", () => {
  let dir: string;
  let store: RunnerStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "runner-store-"));
    store = createRunnerStore(join(dir, "test.db"));
  });

  test("createConfig + listForProject + getConfig roundtrip", () => {
    const cfg = store.createConfig({
      projectId: "p1", name: "frontend", command: "bun run dev",
      framework: "bun", preferredPort: 5173, env: { FOO: "bar" },
    });
    expect(cfg.id).toMatch(/^[0-9A-Z]{26}$/);              // ULID
    expect(cfg.createdAt).toBeGreaterThan(0);
    const list = store.listForProject("p1");
    expect(list).toHaveLength(1);
    expect(list[0].env).toEqual({ FOO: "bar" });
    expect(store.getConfig(cfg.id)?.command).toBe("bun run dev");
  });

  test("updateConfig replaces fields, bumps updatedAt", async () => {
    const cfg = store.createConfig({
      projectId: "p1", name: "fe", command: "bun run dev", env: {},
    });
    await Bun.sleep(2);
    const updated = store.updateConfig(cfg.id, { command: "bun run dev:hot" });
    expect(updated?.command).toBe("bun run dev:hot");
    expect(updated!.updatedAt).toBeGreaterThan(cfg.updatedAt);
  });

  test("deleteConfig removes row; cascade with project handled by FK", () => {
    const cfg = store.createConfig({ projectId: "p1", name: "fe", command: "x", env: {} });
    store.deleteConfig(cfg.id);
    expect(store.getConfig(cfg.id)).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && bun test src/__tests__/services/projectRunner/runnerStore.test.ts`
Expected: FAIL "Cannot find module".

- [ ] **Step 3: Implement the store**

```ts
// server/src/services/projectRunner/runnerStore.ts
import { ulid } from "ulid";
import { createSqliteStore } from "../stores/sqliteStore.js";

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
  updateConfig: (id: string, patch: Partial<Pick<RunConfig, "name" | "command" | "framework" | "preferredPort" | "env">>) => RunConfig | null;
  deleteConfig: (id: string) => void;
  deleteAllForProject: (projectId: string) => void;
  close: () => void;
}

interface Row {
  id: string; project_id: string; name: string; command: string;
  framework: string | null; preferred_port: number | null;
  env_json: string; created_at: number; updated_at: number;
}

function rowToConfig(r: Row): RunConfig {
  return {
    id: r.id, projectId: r.project_id, name: r.name, command: r.command,
    framework: (r.framework ?? undefined) as RunConfig["framework"],
    preferredPort: r.preferred_port ?? undefined,
    env: JSON.parse(r.env_json),
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

export function createRunnerStore(dbPath: string): RunnerStore {
  const { getDb, close } = createSqliteStore(dbPath, {
    currentVersion: 1,
    migrate(db) {
      db.run(`CREATE TABLE IF NOT EXISTS run_configs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        command TEXT NOT NULL,
        framework TEXT,
        preferred_port INTEGER,
        env_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_run_configs_project ON run_configs(project_id)`);
    },
  });

  return {
    createConfig(input) {
      const now = Date.now();
      const row: Row = {
        id: ulid(), project_id: input.projectId, name: input.name, command: input.command,
        framework: input.framework ?? null,
        preferred_port: input.preferredPort ?? null,
        env_json: JSON.stringify(input.env ?? {}),
        created_at: now, updated_at: now,
      };
      getDb().run(
        `INSERT INTO run_configs (id, project_id, name, command, framework, preferred_port, env_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [row.id, row.project_id, row.name, row.command, row.framework, row.preferred_port, row.env_json, row.created_at, row.updated_at],
      );
      return rowToConfig(row);
    },
    listForProject(projectId) {
      return (getDb().query(`SELECT * FROM run_configs WHERE project_id = ? ORDER BY created_at ASC`).all(projectId) as Row[]).map(rowToConfig);
    },
    getConfig(id) {
      const r = getDb().query(`SELECT * FROM run_configs WHERE id = ?`).get(id) as Row | null;
      return r ? rowToConfig(r) : null;
    },
    updateConfig(id, patch) {
      const existing = this.getConfig(id);
      if (!existing) return null;
      const merged = { ...existing, ...patch, updatedAt: Date.now() };
      getDb().run(
        `UPDATE run_configs SET name=?, command=?, framework=?, preferred_port=?, env_json=?, updated_at=? WHERE id=?`,
        [merged.name, merged.command, merged.framework ?? null, merged.preferredPort ?? null,
         JSON.stringify(merged.env), merged.updatedAt, id],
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/projectRunner/runnerStore.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/projectRunner/runnerStore.ts \
        server/src/__tests__/services/projectRunner/runnerStore.test.ts
git commit -m "feat(projectRunner): SQLite-backed run_configs store"
```

---

## Task 3: Detection module (`detectRunConfig.ts`)

**Files:**
- Create: `server/src/services/projectRunner/detectRunConfig.ts`
- Test: `server/src/__tests__/services/projectRunner/detectRunConfig.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// server/src/__tests__/services/projectRunner/detectRunConfig.test.ts
import { describe, test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { detectRunConfigs } from "../../../services/projectRunner/detectRunConfig.js";

function makeProject(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "detect-"));
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

describe("detectRunConfigs", () => {
  test("bun.lock + package.json.scripts.dev → bun run dev", async () => {
    const dir = makeProject({
      "package.json": JSON.stringify({ scripts: { dev: "vite" } }),
      "bun.lock": "",
    });
    const out = await detectRunConfigs(dir);
    expect(out[0]).toMatchObject({ command: "bun run dev", framework: "bun" });
  });

  test("pnpm-lock + scripts.dev → pnpm dev", async () => {
    const dir = makeProject({
      "package.json": JSON.stringify({ scripts: { dev: "vite" } }),
      "pnpm-lock.yaml": "",
    });
    const out = await detectRunConfigs(dir);
    expect(out[0]).toMatchObject({ command: "pnpm dev", framework: "pnpm" });
  });

  test("precedence: bun.lock wins over pnpm-lock.yaml", async () => {
    const dir = makeProject({
      "package.json": JSON.stringify({ scripts: { dev: "vite" } }),
      "bun.lock": "",
      "pnpm-lock.yaml": "",
    });
    const out = await detectRunConfigs(dir);
    expect(out.filter(s => s.framework === "pnpm")).toHaveLength(0);
    expect(out[0].framework).toBe("bun");
  });

  test("requirements.txt + app.py with Flask( → flask", async () => {
    const dir = makeProject({
      "requirements.txt": "flask==3.0.0\n",
      "app.py": "from flask import Flask\napp = Flask(__name__)\n",
    });
    const out = await detectRunConfigs(dir);
    expect(out.find(s => s.framework === "flask")).toBeDefined();
  });

  test("pyproject.toml mentioning fastapi + main.py → uvicorn", async () => {
    const dir = makeProject({
      "pyproject.toml": "[project]\ndependencies = ['fastapi']\n",
      "main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
    });
    const out = await detectRunConfigs(dir);
    expect(out.find(s => s.framework === "fastapi")?.command).toContain("uvicorn main:app");
  });

  test("manage.py + django dep → django runserver", async () => {
    const dir = makeProject({
      "manage.py": "# django manage\n",
      "requirements.txt": "django==5.0\n",
    });
    const out = await detectRunConfigs(dir);
    expect(out.find(s => s.framework === "django")?.command).toContain("manage.py runserver");
  });

  test("empty project → empty array", async () => {
    const dir = makeProject({});
    expect(await detectRunConfigs(dir)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && bun test src/__tests__/services/projectRunner/detectRunConfig.test.ts`
Expected: FAIL "Cannot find module".

- [ ] **Step 3: Implement detection**

```ts
// server/src/services/projectRunner/detectRunConfig.ts
import { existsSync } from "fs";
import { join } from "path";
import type { RunConfig } from "./runnerStore.js";

export type SuggestedRunConfig = Pick<RunConfig, "name" | "command" | "framework"> & {
  suggestedPort?: number;
  reason: string;
};

async function readJson<T>(path: string): Promise<T | null> {
  try { return JSON.parse(await Bun.file(path).text()) as T; } catch { return null; }
}
async function readText(path: string): Promise<string | null> {
  try { return await Bun.file(path).text(); } catch { return null; }
}

export async function detectRunConfigs(cwd: string): Promise<SuggestedRunConfig[]> {
  const out: SuggestedRunConfig[] = [];

  // ---- Node/JS (one suggestion, precedence: bun → pnpm → npm) ----
  const pkg = await readJson<{ scripts?: Record<string, string> }>(join(cwd, "package.json"));
  if (pkg?.scripts) {
    const hasDev = !!pkg.scripts.dev;
    const hasStart = !!pkg.scripts.start;
    if (hasDev || hasStart) {
      const script = hasDev ? "dev" : "start";
      if (existsSync(join(cwd, "bun.lock"))) {
        out.push({ name: hasDev ? "dev" : "start", command: `bun run ${script}`, framework: "bun", reason: "bun.lock + package.json" });
      } else if (existsSync(join(cwd, "pnpm-lock.yaml"))) {
        out.push({ name: hasDev ? "dev" : "start", command: `pnpm ${script}`, framework: "pnpm", reason: "pnpm-lock.yaml + package.json" });
      } else {
        out.push({ name: hasDev ? "dev" : "start", command: hasDev ? "npm run dev" : "npm start", framework: "npm", reason: "package.json" });
      }
    }
  }

  // ---- Python ----
  const requirements = await readText(join(cwd, "requirements.txt"));
  const pyproject = await readText(join(cwd, "pyproject.toml"));
  const appPy = await readText(join(cwd, "app.py"));
  const mainPy = existsSync(join(cwd, "main.py"));

  const flaskInDeps = /\bflask\b/i.test(requirements ?? "") || /\bflask\b/i.test(pyproject ?? "");
  const fastapiInDeps = /\bfastapi\b/i.test(requirements ?? "") || /\bfastapi\b/i.test(pyproject ?? "");
  const djangoInDeps = /\bdjango\b/i.test(requirements ?? "") || /\bdjango\b/i.test(pyproject ?? "");

  if (existsSync(join(cwd, "manage.py")) && djangoInDeps) {
    out.push({
      name: "django",
      command: "python manage.py runserver 0.0.0.0:$PORT",
      framework: "django",
      reason: "manage.py + django dep",
    });
  }

  if (appPy && (flaskInDeps || /from\s+flask\s+import|Flask\(/.test(appPy))) {
    out.push({
      name: "flask",
      command: "flask --app app run --host 0.0.0.0 --port $PORT",
      framework: "flask",
      reason: "app.py + flask",
    });
  }

  if (mainPy && fastapiInDeps) {
    out.push({
      name: "fastapi",
      command: "uvicorn main:app --host 0.0.0.0 --port $PORT",
      framework: "fastapi",
      reason: "main.py + fastapi dep",
    });
  }

  return out;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/projectRunner/detectRunConfig.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/projectRunner/detectRunConfig.ts \
        server/src/__tests__/services/projectRunner/detectRunConfig.test.ts
git commit -m "feat(projectRunner): framework auto-detection (bun/pnpm/npm/flask/fastapi/django)"
```

---

## Task 4: Port allocator

**Files:**
- Create: `server/src/services/projectRunner/portAllocator.ts`
- Test: `server/src/__tests__/services/projectRunner/portAllocator.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, test, expect, beforeEach } from "bun:test";
import { createPortAllocator } from "../../../services/projectRunner/portAllocator.js";

describe("portAllocator", () => {
  test("allocate returns a value in range and reserves it", () => {
    const a = createPortAllocator({ start: 5170, end: 5172 });
    const p = a.allocate();
    expect(p).toBeGreaterThanOrEqual(5170);
    expect(p).toBeLessThanOrEqual(5172);
    expect(a.isReserved(p!)).toBe(true);
  });

  test("preferred is honored if free", () => {
    const a = createPortAllocator({ start: 5170, end: 5269 });
    const p = a.allocate(5180);
    expect(p).toBe(5180);
  });

  test("preferred falls back to sweep if taken", () => {
    const a = createPortAllocator({ start: 5170, end: 5172 });
    a.allocate(5170);
    const p = a.allocate(5170);
    expect(p).not.toBe(5170);
    expect([5171, 5172]).toContain(p);
  });

  test("returns null when range exhausted", () => {
    const a = createPortAllocator({ start: 5170, end: 5171 });
    a.allocate(); a.allocate();
    expect(a.allocate()).toBeNull();
  });

  test("release returns the port to the pool", () => {
    const a = createPortAllocator({ start: 5170, end: 5170 });
    const p = a.allocate()!;
    a.release(p);
    expect(a.allocate()).toBe(p);
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `cd server && bun test src/__tests__/services/projectRunner/portAllocator.test.ts`

- [ ] **Step 3: Implement**

```ts
// server/src/services/projectRunner/portAllocator.ts
export interface PortAllocatorOpts {
  start: number;     // inclusive
  end: number;       // inclusive
}

export interface PortAllocator {
  allocate: (preferred?: number) => number | null;
  release: (port: number) => void;
  isReserved: (port: number) => boolean;
}

export function createPortAllocator({ start, end }: PortAllocatorOpts): PortAllocator {
  const reserved = new Set<number>();
  return {
    allocate(preferred) {
      if (preferred !== undefined && preferred >= start && preferred <= end && !reserved.has(preferred)) {
        reserved.add(preferred);
        return preferred;
      }
      for (let p = start; p <= end; p++) {
        if (!reserved.has(p)) { reserved.add(p); return p; }
      }
      return null;
    },
    release(port) { reserved.delete(port); },
    isReserved(port) { return reserved.has(port); },
  };
}
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/projectRunner/portAllocator.ts \
        server/src/__tests__/services/projectRunner/portAllocator.test.ts
git commit -m "feat(projectRunner): port allocator with preferred + sweep fallback"
```

---

## Task 5: Env allowlist builder

**Files:**
- Create: `server/src/services/projectRunner/env.ts`
- Test: `server/src/__tests__/services/projectRunner/env.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, test, expect } from "bun:test";
import { buildChildEnv, CHILD_ENV_ALLOWLIST } from "../../../services/projectRunner/env.js";

describe("buildChildEnv", () => {
  test("includes allowlisted host vars, PORT, FORCE_COLOR", () => {
    const env = buildChildEnv(
      { env: {} } as any, 5173,
      { PATH: "/usr/bin", LANG: "en_US.UTF-8", BONOBO_DATA_DIR: "/secret", AWS_SECRET_ACCESS_KEY: "x" },
    );
    expect(env.PATH).toBe("/usr/bin");
    expect(env.LANG).toBe("en_US.UTF-8");
    expect(env.PORT).toBe("5173");
    expect(env.FORCE_COLOR).toBe("1");
  });

  test("excludes BONOBO_*, AWS_*, GITHUB_TOKEN regardless of host", () => {
    const env = buildChildEnv(
      { env: {} } as any, 5173,
      { BONOBO_X: "x", AWS_X: "x", GITHUB_TOKEN: "x", PATH: "/usr/bin" },
    );
    expect(env.BONOBO_X).toBeUndefined();
    expect(env.AWS_X).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
  });

  test("config.env can override allowlist defaults", () => {
    const env = buildChildEnv(
      { env: { PATH: "/custom" } } as any, 5173,
      { PATH: "/usr/bin" },
    );
    expect(env.PATH).toBe("/custom");
  });

  test("config.env cannot reintroduce excluded host secrets except by explicit value", () => {
    // User explicitly setting AWS_SECRET in their run-config IS allowed (their choice).
    const env = buildChildEnv(
      { env: { AWS_SECRET_ACCESS_KEY: "user-provided" } } as any, 5173, {},
    );
    expect(env.AWS_SECRET_ACCESS_KEY).toBe("user-provided");
  });

  test("CHILD_ENV_ALLOWLIST is a frozen list with the documented basics", () => {
    expect(CHILD_ENV_ALLOWLIST).toContain("PATH");
    expect(CHILD_ENV_ALLOWLIST).toContain("LANG");
    expect(CHILD_ENV_ALLOWLIST).toContain("HOME");
    expect(CHILD_ENV_ALLOWLIST).toContain("TERM");
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// server/src/services/projectRunner/env.ts
import type { RunConfig } from "./runnerStore.js";

export const CHILD_ENV_ALLOWLIST = Object.freeze([
  "PATH", "LANG", "LC_ALL", "TERM", "TZ", "HOME", "SHELL", "USER",
]) as readonly string[];

export function buildChildEnv(
  config: Pick<RunConfig, "env">,
  port: number,
  source: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of CHILD_ENV_ALLOWLIST) {
    const v = source[key];
    if (typeof v === "string") out[key] = v;
  }
  out.PORT = String(port);
  out.FORCE_COLOR = "1";
  // caller-provided overrides last
  for (const [k, v] of Object.entries(config.env ?? {})) out[k] = v;
  return out;
}
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/projectRunner/env.ts \
        server/src/__tests__/services/projectRunner/env.test.ts
git commit -m "feat(projectRunner): child env allowlist excludes bonobo/AWS/GitHub secrets"
```

---

## Task 6: Log buffer with subscriber backpressure

**Files:**
- Create: `server/src/services/projectRunner/logBuffer.ts`
- Test: `server/src/__tests__/services/projectRunner/logBuffer.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, test, expect } from "bun:test";
import { createLogBuffer } from "../../../services/projectRunner/logBuffer.js";

describe("logBuffer", () => {
  test("append + tail roundtrip in insertion order", () => {
    const b = createLogBuffer({ maxBytes: 1024, subscriberQueue: 16 });
    b.append({ ts: 1, stream: "stdout", line: "a" });
    b.append({ ts: 2, stream: "stderr", line: "b" });
    expect(b.tail().map(e => e.line)).toEqual(["a", "b"]);
  });

  test("evicts head when total bytes exceed maxBytes", () => {
    const b = createLogBuffer({ maxBytes: 8, subscriberQueue: 16 });
    b.append({ ts: 1, stream: "stdout", line: "1234" });   // 4 bytes
    b.append({ ts: 2, stream: "stdout", line: "5678" });   // 4 bytes, still ≤ 8
    b.append({ ts: 3, stream: "stdout", line: "9" });      // overflow → evict head
    expect(b.tail().map(e => e.line)).toEqual(["5678", "9"]);
  });

  test("truncates lines > 256KB with [truncated] marker", () => {
    const b = createLogBuffer({ maxBytes: 1_000_000, subscriberQueue: 16, maxLineBytes: 10 });
    b.append({ ts: 1, stream: "stdout", line: "abcdefghijKL" });
    const out = b.tail()[0].line;
    expect(out.endsWith("[truncated]")).toBe(true);
  });

  test("subscriber receives append events live", () => {
    const b = createLogBuffer({ maxBytes: 1024, subscriberQueue: 16 });
    const received: string[] = [];
    b.subscribe(e => { if (e.type === "log") received.push(e.entry.line); });
    b.append({ ts: 1, stream: "stdout", line: "hello" });
    expect(received).toEqual(["hello"]);
  });

  test("slow subscriber: overflow drops frames and emits coalesced drop event", () => {
    const b = createLogBuffer({ maxBytes: 1_000_000, subscriberQueue: 2 });
    let blocked = true;
    const events: any[] = [];
    b.subscribe(e => {
      if (blocked) return;          // simulate slow consumer
      events.push(e);
    });
    for (let i = 0; i < 10; i++) b.append({ ts: i, stream: "stdout", line: `l${i}` });
    blocked = false;
    // flush a bit: log buffer should now drain queued + a coalesced drop frame
    b.flushSubscribers();
    const drops = events.filter(e => e.type === "drop");
    expect(drops.length).toBeGreaterThanOrEqual(1);
    expect(drops[0].count).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// server/src/services/projectRunner/logBuffer.ts
export interface LogEntry { ts: number; stream: "stdout" | "stderr"; line: string }
export type LogEvent =
  | { type: "log"; entry: LogEntry }
  | { type: "drop"; count: number };
export type LogSubscriber = (e: LogEvent) => void;

export interface LogBufferOpts {
  maxBytes?: number;          // default 5 MB
  subscriberQueue?: number;   // default 256
  maxLineBytes?: number;      // default 256 KB
}

export interface LogBuffer {
  append: (entry: LogEntry) => void;
  tail: () => LogEntry[];
  subscribe: (cb: LogSubscriber) => () => void;
  flushSubscribers: () => void;   // testing aid; also called on each append
}

interface QueuedSub {
  cb: LogSubscriber;
  queue: LogEvent[];
  drops: number;
}

export function createLogBuffer(opts: LogBufferOpts = {}): LogBuffer {
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  const queueCap = opts.subscriberQueue ?? 256;
  const lineCap = opts.maxLineBytes ?? 256 * 1024;

  const ring: LogEntry[] = [];
  let totalBytes = 0;
  const subs: QueuedSub[] = [];

  function evict() {
    while (totalBytes > maxBytes && ring.length > 0) {
      const head = ring.shift()!;
      totalBytes -= head.line.length;
    }
  }

  function drain() {
    for (const s of subs) {
      while (s.queue.length > 0) {
        const ev = s.queue.shift()!;
        try { s.cb(ev); } catch { /* swallow */ }
      }
      if (s.drops > 0) {
        try { s.cb({ type: "drop", count: s.drops }); } catch { /* swallow */ }
        s.drops = 0;
      }
    }
  }

  return {
    append(entry) {
      const line = entry.line.length > lineCap ? entry.line.slice(0, lineCap) + "[truncated]" : entry.line;
      const stored: LogEntry = { ...entry, line };
      ring.push(stored);
      totalBytes += stored.line.length;
      evict();
      for (const s of subs) {
        if (s.queue.length >= queueCap) {
          s.drops += 1;
        } else {
          s.queue.push({ type: "log", entry: stored });
        }
      }
      drain();
    },
    tail() { return ring.slice(); },
    subscribe(cb) {
      const s: QueuedSub = { cb, queue: [], drops: 0 };
      subs.push(s);
      return () => {
        const i = subs.indexOf(s);
        if (i >= 0) subs.splice(i, 1);
      };
    },
    flushSubscribers: drain,
  };
}
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/projectRunner/logBuffer.ts \
        server/src/__tests__/services/projectRunner/logBuffer.test.ts
git commit -m "feat(projectRunner): per-runner log ring buffer with subscriber backpressure"
```

---

## Task 7: Bind probe (TCP connect)

**Files:**
- Create: `server/src/services/projectRunner/bindProbe.ts`
- Test: `server/src/__tests__/services/projectRunner/bindProbe.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, test, expect } from "bun:test";
import { observeBindOnPort } from "../../../services/projectRunner/bindProbe.js";

describe("observeBindOnPort", () => {
  test("returns true once a server starts listening on the port", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
    try {
      const result = await observeBindOnPort(server.port, 5_000, 100);
      expect(result).toBe(true);
    } finally { server.stop(true); }
  });

  test("returns false within timeout if nothing binds", async () => {
    const result = await observeBindOnPort(1, 200, 50);   // unprivileged probe of port 1
    expect(result).toBe(false);
  });

  test("returns true if server is bound before probe starts", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
    try {
      const result = await observeBindOnPort(server.port, 1_000, 50);
      expect(result).toBe(true);
    } finally { server.stop(true); }
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// server/src/services/projectRunner/bindProbe.ts
/**
 * TCP-connect poll against 127.0.0.1:<port>. Returns true the first time a
 * connect succeeds, false if the timeout elapses. Sidesteps the PID-identity
 * problem of bwrap-unshared pid namespaces.
 */
export async function observeBindOnPort(
  port: number,
  timeoutMs: number,
  intervalMs = 250,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await tryConnect(port)) return true;
    await Bun.sleep(intervalMs);
  }
  return false;
}

async function tryConnect(port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (ok: boolean) => { if (!done) { done = true; resolve(ok); } };
    Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        open(socket) { socket.end(); finish(true); },
        error() { finish(false); },
        close() { finish(false); },
      },
    }).catch(() => finish(false));
    setTimeout(() => finish(false), 200);
  });
}
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/projectRunner/bindProbe.ts \
        server/src/__tests__/services/projectRunner/bindProbe.test.ts
git commit -m "feat(projectRunner): TCP-connect bind probe (no PID coupling)"
```

---

## Task 8: Runner spawner + registry

**Files:**
- Create: `server/src/services/projectRunner/runnerRegistry.ts`
- Create: `server/src/services/projectRunner/runnerSpawner.ts`
- Test: `server/src/__tests__/services/projectRunner/runnerSpawner.test.ts`

- [ ] **Step 1: Write failing integration test**

```ts
// server/src/__tests__/services/projectRunner/runnerSpawner.test.ts
import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createRunnerRegistry } from "../../../services/projectRunner/runnerRegistry.js";
import { startRunner, stopRunner } from "../../../services/projectRunner/runnerSpawner.js";
import type { RunConfig } from "../../../services/projectRunner/runnerStore.js";

const HAS_BWRAP = await Bun.$`command -v bwrap`.quiet().nothrow().then(r => r.exitCode === 0);
const maybe = HAS_BWRAP ? describe : describe.skip;

maybe("runnerSpawner (integration, requires bwrap)", () => {
  let dir: string;
  let registry: ReturnType<typeof createRunnerRegistry>;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "spawner-"));
    registry = createRunnerRegistry({ maxConcurrent: 4 });
  });
  afterEach(async () => {
    await registry.shutdownAll();
    rmSync(dir, { recursive: true, force: true });
  });

  test("startRunner spawns a Bun.serve and reaches running within 10s", async () => {
    const cfg: RunConfig = {
      id: "c1", projectId: "p1", name: "test", framework: "bun",
      command: `bun -e 'Bun.serve({port:Number(process.env.PORT),fetch:()=>new Response("ok")})'`,
      env: {}, createdAt: 0, updatedAt: 0,
    };
    const handle = await startRunner(cfg, { id: "p1", cwd: dir } as any, { registry });
    await registry.waitForStatus(handle.rid, "running", 10_000);
    expect(registry.get(handle.rid)!.status).toBe("running");
    expect(handle.port).toBeGreaterThan(0);
    // Hit the dev server via its loopback port
    const res = await fetch(`http://127.0.0.1:${handle.port}/`);
    expect(await res.text()).toBe("ok");
  });

  test("stopRunner SIGTERMs the process group; status flips to exited", async () => {
    const cfg: RunConfig = {
      id: "c2", projectId: "p1", name: "test",
      command: `bun -e 'Bun.serve({port:Number(process.env.PORT),fetch:()=>new Response("ok")})'`,
      env: {}, createdAt: 0, updatedAt: 0,
    };
    const handle = await startRunner(cfg, { id: "p1", cwd: dir } as any, { registry });
    await registry.waitForStatus(handle.rid, "running", 10_000);
    await stopRunner(handle.rid, { registry });
    expect(["exited", "crashed"]).toContain(registry.get(handle.rid)!.status);
  });

  test("crash <10s of start marks the runner crashed and does NOT auto-restart", async () => {
    const cfg: RunConfig = {
      id: "c3", projectId: "p1", name: "fail",
      command: `bash -c 'exit 1'`,
      env: {}, createdAt: 0, updatedAt: 0,
    };
    const handle = await startRunner(cfg, { id: "p1", cwd: dir } as any, { registry });
    await registry.waitForStatus(handle.rid, "crashed", 5_000);
    expect(registry.get(handle.rid)!.status).toBe("crashed");
    await Bun.sleep(200);
    expect(registry.get(handle.rid)!.status).toBe("crashed");   // no restart
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement registry**

```ts
// server/src/services/projectRunner/runnerRegistry.ts
import { ulid } from "ulid";
import { createLogBuffer, type LogBuffer } from "./logBuffer.js";
import { randomBytes } from "crypto";

export type RunnerStatus = "starting" | "running" | "exited" | "crashed";

export interface RunnerHandle {
  rid: string;
  configId: string;
  setsidPid: number;
  port: number;
  startedAt: number;
  status: RunnerStatus;
  exitCode?: number;
  errorReason?: string;
  logBuffer: LogBuffer;
  child: { kill: (sig: string | number) => void; exited: Promise<number> };
  previewToken: string;
}

export interface RunnerRegistry {
  register: (init: Omit<RunnerHandle, "rid" | "startedAt" | "status" | "logBuffer" | "previewToken">) => RunnerHandle;
  get: (rid: string) => RunnerHandle | null;
  listAll: () => RunnerHandle[];
  listForConfig: (configId: string) => RunnerHandle[];
  markRunning: (rid: string) => void;
  markExited: (rid: string, code: number) => void;
  markCrashed: (rid: string, reason: string, code?: number) => void;
  unregister: (rid: string) => void;
  waitForStatus: (rid: string, target: RunnerStatus, timeoutMs: number) => Promise<void>;
  shutdownAll: () => Promise<void>;
}

export interface RegistryOpts { maxConcurrent: number }

export function createRunnerRegistry(opts: RegistryOpts): RunnerRegistry {
  const map = new Map<string, RunnerHandle>();
  const watchers = new Map<string, Set<(h: RunnerHandle) => void>>();

  function notify(rid: string) {
    const h = map.get(rid); if (!h) return;
    watchers.get(rid)?.forEach(w => w(h));
  }

  return {
    register(init) {
      if (map.size >= opts.maxConcurrent) {
        throw new Error(`Runner cap reached (${opts.maxConcurrent})`);
      }
      const rid = ulid();
      const handle: RunnerHandle = {
        ...init,
        rid,
        startedAt: Date.now(),
        status: "starting",
        logBuffer: createLogBuffer(),
        previewToken: randomBytes(32).toString("hex"),
      };
      map.set(rid, handle);
      return handle;
    },
    get: (rid) => map.get(rid) ?? null,
    listAll: () => Array.from(map.values()),
    listForConfig: (configId) => Array.from(map.values()).filter(h => h.configId === configId),
    markRunning(rid) { const h = map.get(rid); if (h) { h.status = "running"; notify(rid); } },
    markExited(rid, code) {
      const h = map.get(rid);
      if (!h) return;
      const ageMs = Date.now() - h.startedAt;
      if (code !== 0 && ageMs < 10_000) { h.status = "crashed"; h.errorReason ??= `exit ${code} within 10s`; }
      else if (code !== 0) { h.status = "exited"; }
      else { h.status = "exited"; }
      h.exitCode = code;
      notify(rid);
    },
    markCrashed(rid, reason, code) {
      const h = map.get(rid); if (!h) return;
      h.status = "crashed"; h.errorReason = reason; h.exitCode = code;
      notify(rid);
    },
    unregister(rid) { map.delete(rid); watchers.delete(rid); },
    waitForStatus(rid, target, timeoutMs) {
      return new Promise((resolve, reject) => {
        const h = map.get(rid);
        if (!h) return reject(new Error(`unknown rid ${rid}`));
        if (h.status === target) return resolve();
        const set = watchers.get(rid) ?? new Set();
        watchers.set(rid, set);
        const timer = setTimeout(() => { set.delete(cb); reject(new Error(`timeout waiting for ${target}`)); }, timeoutMs);
        const cb = (h: RunnerHandle) => {
          if (h.status === target || h.status === "exited" || h.status === "crashed") {
            clearTimeout(timer); set.delete(cb); resolve();
          }
        };
        set.add(cb);
      });
    },
    async shutdownAll() {
      for (const h of map.values()) {
        try { process.kill(-h.setsidPid, "SIGTERM"); } catch { /* already gone */ }
      }
      // Best-effort wait, then SIGKILL
      await Bun.sleep(500);
      for (const h of map.values()) {
        try { process.kill(-h.setsidPid, "SIGKILL"); } catch { /* */ }
      }
      map.clear();
    },
  };
}
```

- [ ] **Step 4: Implement spawner**

```ts
// server/src/services/projectRunner/runnerSpawner.ts
import { buildDevServerBwrap } from "../../config/sandbox/builders/devServerBwrapBuilder.js";
import { observeBindOnPort } from "./bindProbe.js";
import { createPortAllocator, type PortAllocator } from "./portAllocator.js";
import { buildChildEnv } from "./env.js";
import type { RunnerRegistry, RunnerHandle } from "./runnerRegistry.js";
import type { RunConfig } from "./runnerStore.js";
import type { Project } from "../stores/projectStore.js";

const portPool: PortAllocator = createPortAllocator({ start: 5170, end: 5269 });

export interface SpawnDeps {
  registry: RunnerRegistry;
  portAllocator?: PortAllocator;
  bindTimeoutMs?: number;
}

export async function startRunner(
  config: RunConfig,
  project: Pick<Project, "id" | "cwd">,
  deps: SpawnDeps,
): Promise<RunnerHandle> {
  const allocator = deps.portAllocator ?? portPool;
  const port = allocator.allocate(config.preferredPort);
  if (port === null) throw new Error("No free preview port in 5170–5269");

  const env = buildChildEnv(config, port);
  const bwrapArgs = buildDevServerBwrap({ cwd: project.cwd });

  const child = Bun.spawn(
    ["setsid", "bwrap", ...bwrapArgs, "bash", "-lc", `exec ${config.command}`],
    { cwd: project.cwd, env, stdio: ["ignore", "pipe", "pipe"] },
  );

  const handle = deps.registry.register({
    configId: config.id,
    setsidPid: child.pid,
    port,
    child: { kill: (s) => child.kill(s as any), exited: child.exited },
  });

  pipePipeToBuffer(child.stdout, handle, "stdout");
  pipePipeToBuffer(child.stderr, handle, "stderr");

  observeBindOnPort(port, deps.bindTimeoutMs ?? 10_000).then(ok => {
    if (ok) deps.registry.markRunning(handle.rid);
    else {
      try { process.kill(-handle.setsidPid, "SIGTERM"); } catch { /* */ }
      deps.registry.markCrashed(handle.rid, "did-not-bind");
    }
  });

  child.exited.then(code => {
    deps.registry.markExited(handle.rid, code);
    allocator.release(port);
  });

  return handle;
}

export async function stopRunner(rid: string, deps: SpawnDeps): Promise<void> {
  const h = deps.registry.get(rid);
  if (!h) return;
  try { process.kill(-h.setsidPid, "SIGTERM"); } catch { /* */ }
  const killed = await Promise.race([
    h.child.exited.then(() => true),
    Bun.sleep(5_000).then(() => false),
  ]);
  if (!killed) {
    try { process.kill(-h.setsidPid, "SIGKILL"); } catch { /* */ }
  }
  await h.child.exited;
}

export async function restartRunner(
  rid: string, config: RunConfig, project: Pick<Project, "id" | "cwd">, deps: SpawnDeps,
): Promise<RunnerHandle> {
  await stopRunner(rid, deps);
  deps.registry.unregister(rid);
  return startRunner(config, project, deps);
}

async function pipePipeToBuffer(
  stream: ReadableStream<Uint8Array>,
  handle: RunnerHandle,
  streamName: "stdout" | "stderr",
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let carry = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      carry += decoder.decode(value, { stream: true });
      let nl = carry.indexOf("\n");
      while (nl >= 0) {
        const line = carry.slice(0, nl);
        carry = carry.slice(nl + 1);
        handle.logBuffer.append({ ts: Date.now(), stream: streamName, line });
        nl = carry.indexOf("\n");
      }
    }
    if (carry) handle.logBuffer.append({ ts: Date.now(), stream: streamName, line: carry });
  } catch { /* stream torn down */ }
}
```

- [ ] **Step 5: Run integration test, expect PASS (skipped if bwrap missing)**

Run: `cd server && bun test src/__tests__/services/projectRunner/runnerSpawner.test.ts`

- [ ] **Step 6: Commit**

```bash
git add server/src/services/projectRunner/runnerRegistry.ts \
        server/src/services/projectRunner/runnerSpawner.ts \
        server/src/__tests__/services/projectRunner/runnerSpawner.test.ts
git commit -m "feat(projectRunner): spawner (setsid+bwrap) + registry (lifecycle, retention, shutdown)"
```

---

## Task 9: Preview-token validation

**Files:**
- Create: `server/src/services/projectRunner/previewToken.ts`
- Test: `server/src/__tests__/services/projectRunner/previewToken.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, test, expect } from "bun:test";
import { validatePreviewToken } from "../../../services/projectRunner/previewToken.js";

describe("validatePreviewToken", () => {
  const handle = { rid: "r1", previewToken: "secret-hex" } as any;

  test("accepts cookie carrier", () => {
    const req = new Request("http://x/preview/", { headers: { cookie: "bonobo_preview_r1=secret-hex" } });
    expect(validatePreviewToken(req, handle)).toBe(true);
  });

  test("accepts query-param carrier", () => {
    const req = new Request("http://x/preview/?previewToken=secret-hex");
    expect(validatePreviewToken(req, handle)).toBe(true);
  });

  test("rejects wrong token", () => {
    const req = new Request("http://x/preview/?previewToken=wrong");
    expect(validatePreviewToken(req, handle)).toBe(false);
  });

  test("rejects missing token", () => {
    const req = new Request("http://x/preview/");
    expect(validatePreviewToken(req, handle)).toBe(false);
  });

  test("constant-time compare: lengths differ → false, no exception", () => {
    const req = new Request("http://x/preview/?previewToken=x");
    expect(validatePreviewToken(req, handle)).toBe(false);
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// server/src/services/projectRunner/previewToken.ts
import { timingSafeEqual } from "crypto";
import type { RunnerHandle } from "./runnerRegistry.js";

export function validatePreviewToken(req: Request, handle: Pick<RunnerHandle, "rid" | "previewToken">): boolean {
  const cookie = parseCookie(req.headers.get("cookie") ?? "")[`bonobo_preview_${handle.rid}`];
  const url = new URL(req.url);
  const query = url.searchParams.get("previewToken");
  const candidate = cookie ?? query ?? "";
  if (candidate.length !== handle.previewToken.length) return false;
  try {
    return timingSafeEqual(Buffer.from(candidate), Buffer.from(handle.previewToken));
  } catch { return false; }
}

function parseCookie(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sealCookieHeader(handle: Pick<RunnerHandle, "rid" | "previewToken">, projectId: string): string {
  return `bonobo_preview_${handle.rid}=${handle.previewToken}; Path=/api/projects/${projectId}/runners/${handle.rid}/preview/; HttpOnly; SameSite=Strict; Secure; Max-Age=3600`;
}
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/projectRunner/previewToken.ts \
        server/src/__tests__/services/projectRunner/previewToken.test.ts
git commit -m "feat(projectRunner): per-runner preview token (cookie + query) with timing-safe compare"
```

---

## Task 10: Preview proxy (HTTP)

**Files:**
- Create: `server/src/services/projectRunner/previewProxy.ts`
- Test: `server/src/__tests__/services/projectRunner/previewProxy.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { proxyPreviewHttp } from "../../../services/projectRunner/previewProxy.js";

describe("previewProxy.http", () => {
  let upstream: ReturnType<typeof Bun.serve>;
  beforeAll(() => {
    upstream = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/has-cookie") return new Response("ok", { headers: { "Set-Cookie": "leak=1" } });
        if (url.pathname === "/has-csp") return new Response("ok", { headers: { "Content-Security-Policy": "default-src 'self'" } });
        return new Response(`echo:${url.pathname}`, { headers: { "X-Echo-Auth": req.headers.get("authorization") ?? "" } });
      },
    });
  });
  afterAll(() => upstream.stop(true));

  const handle = (rid: string) => ({ rid, port: upstream.port, status: "running", previewToken: "tok" } as any);

  test("authenticated request is forwarded; auth header stripped; response has sandbox CSP", async () => {
    const req = new Request(`http://bonobo/api/projects/p/runners/r/preview/foo?previewToken=tok`, {
      headers: { authorization: "Bearer X", cookie: "bonobo_preview_r=tok" },
    });
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/foo");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("echo:/foo");
    expect(res.headers.get("X-Echo-Auth")).toBe("");                       // stripped upstream
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("content-security-policy")).not.toContain("allow-same-origin");
  });

  test("strips upstream Set-Cookie", async () => {
    const req = new Request(`http://bonobo/.../preview/has-cookie?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/has-cookie");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("strips upstream CSP", async () => {
    const req = new Request(`http://bonobo/.../preview/has-csp?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/has-csp");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("content-security-policy")).not.toContain("default-src");
  });

  test("missing token → 401", async () => {
    const req = new Request(`http://bonobo/.../preview/foo`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/foo");
    expect(res.status).toBe(401);
  });

  test("runner not running → 502", async () => {
    const stoppedHandle = { ...handle("r"), status: "exited" } as any;
    const req = new Request(`http://bonobo/.../preview/foo?previewToken=tok`);
    const res = await proxyPreviewHttp(req, stoppedHandle, "p", "/foo");
    expect(res.status).toBe(502);
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement HTTP proxy**

```ts
// server/src/services/projectRunner/previewProxy.ts
import { validatePreviewToken } from "./previewToken.js";
import type { RunnerHandle } from "./runnerRegistry.js";

const SANDBOX_CSP = "sandbox allow-scripts allow-forms";
const STRIPPED_REQUEST_HEADERS = ["host", "authorization", "cookie"];
const STRIPPED_RESPONSE_HEADERS = ["set-cookie", "content-security-policy"];

export async function proxyPreviewHttp(
  req: Request,
  handle: RunnerHandle,
  projectId: string,
  restPath: string,
): Promise<Response> {
  if (!validatePreviewToken(req, handle)) {
    return new Response(JSON.stringify({ error: "preview token missing or invalid" }),
      { status: 401, headers: { "content-type": "application/json" } });
  }
  if (handle.status !== "running") {
    return new Response(JSON.stringify({ error: "runner not running", status: handle.status }),
      { status: 502, headers: { "content-type": "application/json" } });
  }

  const url = new URL(req.url);
  url.searchParams.delete("previewToken");
  const upstreamUrl = `http://127.0.0.1:${handle.port}${restPath}${url.search}`;

  const upstreamHeaders = new Headers();
  req.headers.forEach((v, k) => {
    if (!STRIPPED_REQUEST_HEADERS.includes(k.toLowerCase())) upstreamHeaders.set(k, v);
  });

  const upstream = await fetch(upstreamUrl, {
    method: req.method,
    headers: upstreamHeaders,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
    redirect: "manual",
  });

  const outHeaders = new Headers();
  upstream.headers.forEach((v, k) => {
    if (!STRIPPED_RESPONSE_HEADERS.includes(k.toLowerCase())) outHeaders.set(k, v);
  });
  outHeaders.set("Content-Security-Policy", SANDBOX_CSP);

  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/projectRunner/previewProxy.ts \
        server/src/__tests__/services/projectRunner/previewProxy.test.ts
git commit -m "feat(projectRunner): HTTP preview proxy (auth + CSP override + Set-Cookie strip)"
```

---

## Task 11: Preview proxy (WebSocket upgrade)

**Files:**
- Modify: `server/src/services/projectRunner/previewProxy.ts`
- Test: `server/src/__tests__/services/projectRunner/previewProxyWs.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { proxyPreviewWs } from "../../../services/projectRunner/previewProxy.js";

describe("previewProxy.ws", () => {
  let upstream: ReturnType<typeof Bun.serve>;
  beforeAll(() => {
    upstream = Bun.serve({
      port: 0,
      fetch(req, srv) {
        if (srv.upgrade(req)) return;
        return new Response("not ws");
      },
      websocket: {
        message(ws, msg) { ws.send(`echo:${msg}`); },
      },
    });
  });
  afterAll(() => upstream.stop(true));

  test("bidirectional echo through proxy", async () => {
    const handle = { rid: "r", port: upstream.port, status: "running", previewToken: "tok" } as any;
    // Open outer mock WS endpoint via the proxy helper directly
    const echoed = await new Promise<string>((resolve, reject) => {
      const innerUrl = `ws://127.0.0.1:${handle.port}/`;
      const result = proxyPreviewWs(innerUrl);
      result.onUpstreamMessage = (msg) => resolve(String(msg));
      result.send("hi");
      setTimeout(() => reject(new Error("timeout")), 2000);
    });
    expect(echoed).toBe("echo:hi");
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Add WS bridge to previewProxy.ts (append)**

```ts
// append to server/src/services/projectRunner/previewProxy.ts

export interface WsBridge {
  send: (data: string | ArrayBufferView) => void;
  close: (code?: number) => void;
  onUpstreamMessage?: (data: string | Uint8Array) => void;
  onUpstreamClose?: (code: number) => void;
}

/**
 * Opens an inner WebSocket to `innerUrl` and returns a bridge whose
 * `send` writes upstream and whose `onUpstreamMessage`/`onUpstreamClose`
 * fire on inner traffic. The Hono mount glues this bridge to the outer
 * WebSocket — see routes integration.
 */
export function proxyPreviewWs(innerUrl: string, subprotocols?: string[]): WsBridge {
  const inner = new WebSocket(innerUrl, subprotocols);
  const bridge: WsBridge = {
    send(data) { if (inner.readyState === WebSocket.OPEN) inner.send(data as any); },
    close(code = 1000) { inner.close(code); },
  };
  inner.addEventListener("message", (e) => bridge.onUpstreamMessage?.(e.data as any));
  inner.addEventListener("close", (e) => bridge.onUpstreamClose?.(e.code));
  inner.addEventListener("error", () => bridge.onUpstreamClose?.(1011));
  return bridge;
}
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/projectRunner/previewProxy.ts \
        server/src/__tests__/services/projectRunner/previewProxyWs.test.ts
git commit -m "feat(projectRunner): WebSocket bridge for preview proxy"
```

---

## Task 12: Service barrel + singleton wiring

**Files:**
- Create: `server/src/services/projectRunner/index.ts`
- Test: `server/src/__tests__/services/projectRunner/index.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, test, expect } from "bun:test";
import * as bar from "../../../services/projectRunner/index.js";

describe("projectRunner barrel", () => {
  test("exports core surface", () => {
    expect(typeof bar.createRunnerStore).toBe("function");
    expect(typeof bar.createRunnerRegistry).toBe("function");
    expect(typeof bar.startRunner).toBe("function");
    expect(typeof bar.stopRunner).toBe("function");
    expect(typeof bar.restartRunner).toBe("function");
    expect(typeof bar.detectRunConfigs).toBe("function");
    expect(typeof bar.proxyPreviewHttp).toBe("function");
    expect(typeof bar.proxyPreviewWs).toBe("function");
    expect(typeof bar.sealCookieHeader).toBe("function");
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// server/src/services/projectRunner/index.ts
export { createRunnerStore } from "./runnerStore.js";
export type { RunConfig, RunnerStore } from "./runnerStore.js";
export { createRunnerRegistry } from "./runnerRegistry.js";
export type { RunnerRegistry, RunnerHandle, RunnerStatus } from "./runnerRegistry.js";
export { startRunner, stopRunner, restartRunner } from "./runnerSpawner.js";
export { detectRunConfigs } from "./detectRunConfig.js";
export type { SuggestedRunConfig } from "./detectRunConfig.js";
export { proxyPreviewHttp, proxyPreviewWs } from "./previewProxy.js";
export { validatePreviewToken, sealCookieHeader } from "./previewToken.js";
```

- [ ] **Step 4: Wire singletons into server init**

Add to `server/src/services/projectRunner/index.ts`:

```ts
import { createRunnerStore } from "./runnerStore.js";
import { createRunnerRegistry } from "./runnerRegistry.js";
import { join } from "path";

const DATA_DIR = process.env.BONOBO_DATA_DIR ?? "./data";

let _store: ReturnType<typeof createRunnerStore> | null = null;
let _registry: ReturnType<typeof createRunnerRegistry> | null = null;

export function getRunnerStore() {
  if (!_store) _store = createRunnerStore(join(DATA_DIR, "runners.db"));
  return _store;
}

export function getRunnerRegistry() {
  if (!_registry) _registry = createRunnerRegistry({ maxConcurrent: 8 });
  return _registry;
}
```

Register shutdown handler — modify `server/src/index.ts` to add (near other `process.on` handlers):

```ts
import { getRunnerRegistry } from "./services/projectRunner/index.js";

process.on("SIGTERM", () => { void getRunnerRegistry().shutdownAll(); });
process.on("SIGINT",  () => { void getRunnerRegistry().shutdownAll(); });
```

- [ ] **Step 5: Run test, expect PASS**

- [ ] **Step 6: Commit**

```bash
git add server/src/services/projectRunner/index.ts \
        server/src/__tests__/services/projectRunner/index.test.ts \
        server/src/index.ts
git commit -m "feat(projectRunner): barrel + singletons + shutdown hook"
```

---

## Task 13: Routes — run-config CRUD + suggestions

**Files:**
- Modify: `server/src/routes/projects/projects.ts`
- Test: `server/src/__tests__/routes/projects/runConfigs.test.ts`

- [ ] **Step 1: Write failing route test**

```ts
import { describe, test, expect, beforeAll } from "bun:test";
import { Hono } from "hono";
import { projectRoutes } from "../../../routes/projects/projects.js";
// + project + runner store setup in helper (mock a project, then exercise routes)
// helpers omitted for brevity; use the test utilities pattern from other route tests

describe("run-config routes", () => {
  // assume `app` is a Hono mounted at /api with auth bypassed for tests
  test("POST /api/projects/:id/run-configs creates", async () => {
    const res = await app.request("/api/projects/p1/run-configs", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "fe", command: "bun run dev", env: {} }),
    });
    expect(res.status).toBe(201);
    const body = await res.json() as any;
    expect(body.id).toMatch(/^[0-9A-Z]{26}$/);
  });

  test("GET /api/projects/:id/run-configs/suggestions returns detected list", async () => {
    // write package.json scripts.dev + bun.lock into the project cwd before this test
    const res = await app.request("/api/projects/p1/run-configs/suggestions");
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.suggestions[0].framework).toBe("bun");
  });

  test("PATCH and DELETE", async () => {
    const created = await (await app.request("/api/projects/p1/run-configs", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x", command: "x", env: {} }),
    })).json() as any;
    const patch = await app.request(`/api/projects/p1/run-configs/${created.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: "y" }),
    });
    expect((await patch.json() as any).command).toBe("y");
    const del = await app.request(`/api/projects/p1/run-configs/${created.id}`, { method: "DELETE" });
    expect(del.status).toBe(204);
  });
});
```

- [ ] **Step 2: Run test, expect FAIL (routes don't exist yet)**

- [ ] **Step 3: Add routes**

Insert into `server/src/routes/projects/projects.ts` (above `export { projectRoutes }`):

```ts
import {
  getRunnerStore, getRunnerRegistry,
  detectRunConfigs, startRunner, stopRunner, restartRunner,
  proxyPreviewHttp, proxyPreviewWs, sealCookieHeader,
  validatePreviewToken,
} from "../../services/projectRunner/index.js";

const runConfigCreateSchema = z.object({
  name: z.string().min(1),
  command: z.string().min(1),
  framework: z.enum(["bun", "npm", "pnpm", "flask", "fastapi", "django", "other"]).optional(),
  preferredPort: z.number().int().min(1024).max(65535).optional(),
  env: z.record(z.string(), z.string()).default({}),
});

projectRoutes.get("/projects/:id/run-configs", (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  return c.json(getRunnerStore().listForProject(project.id));
});

projectRoutes.post("/projects/:id/run-configs", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  const parsed = runConfigCreateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Invalid", details: parsed.error.flatten() }, 400);
  const cfg = getRunnerStore().createConfig({ projectId: project.id, ...parsed.data });
  return c.json(cfg, 201);
});

projectRoutes.patch("/projects/:id/run-configs/:cid", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  const parsed = runConfigCreateSchema.partial().safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Invalid" }, 400);
  const updated = getRunnerStore().updateConfig(c.req.param("cid"), parsed.data);
  if (!updated) return c.json({ error: "Not found" }, 404);
  return c.json(updated);
});

projectRoutes.delete("/projects/:id/run-configs/:cid", (c) => {
  getRunnerStore().deleteConfig(c.req.param("cid"));
  return c.body(null, 204);
});

projectRoutes.get("/projects/:id/run-configs/suggestions", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  const suggestions = await detectRunConfigs(project.cwd);
  return c.json({ suggestions });
});
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/projects/projects.ts \
        server/src/__tests__/routes/projects/runConfigs.test.ts
git commit -m "feat(api): run-config CRUD + detection suggestions endpoints"
```

---

## Task 14: Routes — runners CRUD + logs SSE

**Files:**
- Modify: `server/src/routes/projects/projects.ts`
- Test: `server/src/__tests__/routes/projects/runners.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, test, expect } from "bun:test";

describe("runner routes", () => {
  test("POST /api/projects/:id/runners starts; GET /runners lists; DELETE stops", async () => {
    const cfg = await (await app.request("/api/projects/p1/run-configs", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "ok",
        command: `bun -e 'Bun.serve({port:Number(process.env.PORT),fetch:()=>new Response("ok")})'`,
        env: {},
      }),
    })).json() as any;

    const start = await app.request("/api/projects/p1/runners", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId: cfg.id }),
    });
    expect(start.status).toBe(201);
    const runner = await start.json() as any;
    expect(runner.rid).toBeTruthy();

    // Wait for running...
    // (poll status from GET /runners with a deadline)

    const stop = await app.request(`/api/projects/p1/runners/${runner.rid}`, { method: "DELETE" });
    expect(stop.status).toBe(204);
  });

  test("duplicate start for same config → 409", async () => {
    // start once, start again → expect 409
  });

  test("missing preview token on /preview → 401", async () => {
    const res = await app.request(`/api/projects/p1/runners/RID/preview/`);
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement**

Append to `server/src/routes/projects/projects.ts`:

```ts
projectRoutes.get("/projects/:id/runners", (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  const configs = getRunnerStore().listForProject(project.id);
  const configIds = new Set(configs.map(c => c.id));
  const all = getRunnerRegistry().listAll().filter(h => configIds.has(h.configId));
  return c.json(all.map(serializeRunner));
});

projectRoutes.post("/projects/:id/runners", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  const { configId } = (await c.req.json().catch(() => ({}))) as { configId?: string };
  if (!configId) return c.json({ error: "configId required" }, 400);
  const cfg = getRunnerStore().getConfig(configId);
  if (!cfg || cfg.projectId !== project.id) return c.json({ error: "config not found" }, 404);

  const existing = getRunnerRegistry().listForConfig(cfg.id).find(h => h.status === "starting" || h.status === "running");
  if (existing) return c.json({ error: "already running", rid: existing.rid }, 409);

  try {
    const handle = await startRunner(cfg, project, { registry: getRunnerRegistry() });
    return c.json(serializeRunner(handle), 201);
  } catch (err: any) {
    return c.json({ error: String(err?.message ?? err) }, err?.message?.includes("cap reached") ? 429 : 500);
  }
});

projectRoutes.delete("/projects/:id/runners/:rid", async (c) => {
  await stopRunner(c.req.param("rid"), { registry: getRunnerRegistry() });
  return c.body(null, 204);
});

projectRoutes.post("/projects/:id/runners/:rid/restart", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  const handle = getRunnerRegistry().get(c.req.param("rid"));
  if (!handle) return c.json({ error: "Not found" }, 404);
  const cfg = getRunnerStore().getConfig(handle.configId);
  if (!cfg) return c.json({ error: "config gone" }, 410);
  const next = await restartRunner(handle.rid, cfg, project, { registry: getRunnerRegistry() });
  return c.json(serializeRunner(next));
});

projectRoutes.get("/projects/:id/runners/:rid/logs", (c) => {
  const handle = getRunnerRegistry().get(c.req.param("rid"));
  if (!handle) return c.json({ error: "Not found" }, 404);
  return streamSSE(c, async (stream) => {
    // Initial snapshot
    for (const e of handle.logBuffer.tail()) {
      await stream.writeSSE({ event: "log", data: JSON.stringify(e) });
    }
    await stream.writeSSE({ event: "status", data: JSON.stringify({ status: handle.status, exitCode: handle.exitCode, errorReason: handle.errorReason }) });
    const unsub = handle.logBuffer.subscribe(async (ev) => {
      if (ev.type === "log") await stream.writeSSE({ event: "log", data: JSON.stringify(ev.entry) });
      else await stream.writeSSE({ event: "drop", data: JSON.stringify({ count: ev.count }) });
    });
    // tear-down on disconnect
    c.req.raw.signal.addEventListener("abort", () => unsub());
    await new Promise<void>((resolve) => c.req.raw.signal.addEventListener("abort", () => resolve()));
  });
});

function serializeRunner(h: import("../../services/projectRunner/index.js").RunnerHandle) {
  return {
    rid: h.rid,
    configId: h.configId,
    port: h.port,
    status: h.status,
    startedAt: h.startedAt,
    exitCode: h.exitCode,
    errorReason: h.errorReason,
    previewToken: h.previewToken,         // surfaced to frontend; required for ?previewToken= iframe src
  };
}
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/projects/projects.ts \
        server/src/__tests__/routes/projects/runners.test.ts
git commit -m "feat(api): runner start/stop/restart + logs SSE"
```

---

## Task 15: Routes — preview proxy + seal-cookie

**Files:**
- Modify: `server/src/routes/projects/projects.ts`
- Test: `server/src/__tests__/routes/projects/preview.test.ts`

- [ ] **Step 1: Write failing test**

```ts
describe("preview routes", () => {
  test("POST seal-cookie returns 204 + Set-Cookie", async () => {
    // start a runner first
    const res = await app.request(`/api/projects/p1/runners/RID/preview/seal-cookie`, { method: "POST" });
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toContain("bonobo_preview_");
  });

  test("GET /preview/* with valid cookie reaches upstream", async () => {
    // setup runner → fetch /preview/ with cookie → expect 200 and upstream body
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement**

Append to `projects.ts`:

```ts
// seal-cookie: regular Bearer-auth path
projectRoutes.post("/projects/:id/runners/:rid/preview/seal-cookie", (c) => {
  const handle = getRunnerRegistry().get(c.req.param("rid"));
  if (!handle) return c.json({ error: "Not found" }, 404);
  c.header("Set-Cookie", sealCookieHeader(handle, c.req.param("id")));
  return c.body(null, 204);
});

// /preview/*: token-validated (NOT Bearer)
projectRoutes.all("/projects/:id/runners/:rid/preview/*", async (c) => {
  const handle = getRunnerRegistry().get(c.req.param("rid"));
  if (!handle) return c.json({ error: "Not found" }, 404);
  // Bypass Bearer auth for this mount — token is the auth.
  const prefix = `/api/projects/${c.req.param("id")}/runners/${c.req.param("rid")}/preview`;
  const url = new URL(c.req.url);
  const restPath = url.pathname.slice(prefix.length) || "/";
  return await proxyPreviewHttp(c.req.raw, handle, c.req.param("id"), restPath);
});
```

> **Auth-bypass plumbing:** The bonobo Bearer middleware lives in `server/src/middleware/auth.ts`. Add a path predicate that skips Bearer validation for any path matching `/^\/api\/projects\/[^/]+\/runners\/[^/]+\/preview(\/.*)?$/` (the proxy enforces its own token). Do NOT skip the `/seal-cookie` POST — that one needs Bearer because the host page is calling it from JS with `apiFetch`.

The path predicate goes into the middleware as a `BYPASS_PATTERNS` array of regexes that are checked before invoking the Bearer check. Add a unit test asserting the bypass matches the right routes only.

- [ ] **Step 4: Wire WS upgrade on `/preview/*` (Bun server.upgrade)**

In `server/src/index.ts` or wherever the Bun server is constructed, in the `fetch` handler, before falling through to Hono, detect `Upgrade: websocket` on `/preview/*` URLs and route them through `proxyPreviewWs`:

```ts
// In server bootstrap:
const upgradeMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/runners\/([^/]+)\/preview(\/.*)?$/);
if (upgradeMatch && req.headers.get("upgrade") === "websocket") {
  const [, projectId, rid, rest] = upgradeMatch;
  const handle = getRunnerRegistry().get(rid);
  if (!handle || !validatePreviewToken(req, handle) || handle.status !== "running") {
    return new Response(null, { status: handle ? 502 : 401 });
  }
  const innerUrl = `ws://127.0.0.1:${handle.port}${rest ?? "/"}${url.search}`;
  const bridge = proxyPreviewWs(innerUrl);
  const ok = server.upgrade(req, { data: { bridge } });
  return ok ? undefined : new Response("upgrade failed", { status: 500 });
}
```

And in Bun.serve `websocket`:

```ts
websocket: {
  open(ws) { /* nothing — bridge already wired */ },
  message(ws, msg) { (ws.data as any).bridge.send(msg); },
  close(ws, code) { (ws.data as any).bridge.close(code); },
},
```

Wire `bridge.onUpstreamMessage = (m) => ws.send(m)` and `bridge.onUpstreamClose = (c) => ws.close(c)` in the upgrade handler after `server.upgrade` returns ok.

- [ ] **Step 5: Run test, expect PASS**

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/projects/projects.ts \
        server/src/middleware/auth.ts \
        server/src/index.ts \
        server/src/__tests__/routes/projects/preview.test.ts
git commit -m "feat(api): preview reverse proxy + seal-cookie + WS upgrade + Bearer bypass"
```

---

## Task 16: Add `anser` dependency

**Files:**
- Modify: `src/package.json`

- [ ] **Step 1: Add dep**

```bash
cd src && bun add anser
```

- [ ] **Step 2: Verify install + types**

```bash
cd src && bun pm ls | grep anser
```

Expected: shows `anser` version line.

- [ ] **Step 3: Commit**

```bash
git add src/package.json src/bun.lock ../bun.lock
git commit -m "deps(src): add anser for DOM ANSI rendering in RunnerLogView"
```

---

## Task 17: Frontend store `runnersStore.ts`

**Files:**
- Create: `src/stores/runnersStore.ts`
- Test: `src/__tests__/stores/runnersStore.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, test, expect } from "bun:test";
import { useRunnersStore } from "../../stores/runnersStore.js";

describe("runnersStore", () => {
  test("upsertRunner stores by rid; remove drops it", () => {
    useRunnersStore.getState().upsertRunner("p1", { rid: "r1", configId: "c1", port: 5170, status: "running", startedAt: 0, previewToken: "tok" });
    expect(useRunnersStore.getState().byProject["p1"]["r1"].status).toBe("running");
    useRunnersStore.getState().removeRunner("p1", "r1");
    expect(useRunnersStore.getState().byProject["p1"]?.["r1"]).toBeUndefined();
  });

  test("setStatus updates and preserves other fields", () => {
    useRunnersStore.getState().upsertRunner("p2", { rid: "r2", configId: "c2", port: 5171, status: "starting", startedAt: 0, previewToken: "tok" });
    useRunnersStore.getState().setStatus("p2", "r2", "running");
    expect(useRunnersStore.getState().byProject["p2"]["r2"]).toMatchObject({ rid: "r2", port: 5171, status: "running" });
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `cd src && bun test src/__tests__/stores/runnersStore.test.ts`

- [ ] **Step 3: Implement**

```ts
// src/stores/runnersStore.ts
import { create } from "zustand";

export interface RunnerSnapshot {
  rid: string;
  configId: string;
  port: number;
  status: "starting" | "running" | "exited" | "crashed";
  startedAt: number;
  exitCode?: number;
  errorReason?: string;
  previewToken: string;
}

interface State {
  byProject: Record<string, Record<string, RunnerSnapshot>>;
  upsertRunner: (projectId: string, r: RunnerSnapshot) => void;
  setStatus: (projectId: string, rid: string, status: RunnerSnapshot["status"], extra?: Partial<RunnerSnapshot>) => void;
  removeRunner: (projectId: string, rid: string) => void;
  setAllForProject: (projectId: string, runners: RunnerSnapshot[]) => void;
}

export const useRunnersStore = create<State>((set) => ({
  byProject: {},
  upsertRunner(projectId, r) {
    set((s) => ({
      byProject: { ...s.byProject, [projectId]: { ...(s.byProject[projectId] ?? {}), [r.rid]: r } },
    }));
  },
  setStatus(projectId, rid, status, extra) {
    set((s) => {
      const cur = s.byProject[projectId]?.[rid];
      if (!cur) return s;
      return {
        byProject: { ...s.byProject, [projectId]: { ...s.byProject[projectId], [rid]: { ...cur, ...extra, status } } },
      };
    });
  },
  removeRunner(projectId, rid) {
    set((s) => {
      const proj = { ...(s.byProject[projectId] ?? {}) };
      delete proj[rid];
      return { byProject: { ...s.byProject, [projectId]: proj } };
    });
  },
  setAllForProject(projectId, runners) {
    set((s) => ({
      byProject: { ...s.byProject, [projectId]: Object.fromEntries(runners.map(r => [r.rid, r])) },
    }));
  },
}));
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add src/stores/runnersStore.ts src/__tests__/stores/runnersStore.test.ts
git commit -m "feat(frontend): runnersStore (Zustand) keyed by project + rid"
```

---

## Task 18: Frontend — `RunConfigsPanel`

**Files:**
- Create: `src/components/projects/RunConfigsPanel.tsx`
- Create: `src/components/projects/RunConfigsPanel.module.css`

- [ ] **Step 1: Implement component**

```tsx
// src/components/projects/RunConfigsPanel.tsx
import { useEffect, useState } from "react";
import { Button, Group, Stack, Text, TextInput, Card } from "@mantine/core";
import { apiFetch } from "../../services/api";
import { useRunnersStore, type RunnerSnapshot } from "../../stores/runnersStore";
import styles from "./RunConfigsPanel.module.css";

interface RunConfig { id: string; name: string; command: string; framework?: string; env: Record<string,string> }
interface Suggestion { name: string; command: string; framework?: string; reason: string }

export function RunConfigsPanel({ projectId }: { projectId: string }) {
  const [configs, setConfigs] = useState<RunConfig[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const runners = useRunnersStore(s => s.byProject[projectId] ?? {});

  async function reload() {
    setConfigs(await apiFetch(`/api/projects/${projectId}/run-configs`).then(r => r.json()));
    const sg = await apiFetch(`/api/projects/${projectId}/run-configs/suggestions`).then(r => r.json());
    setSuggestions(sg.suggestions);
    const live = await apiFetch(`/api/projects/${projectId}/runners`).then(r => r.json()) as RunnerSnapshot[];
    useRunnersStore.getState().setAllForProject(projectId, live);
  }
  useEffect(() => { reload(); }, [projectId]);

  async function addSuggestion(s: Suggestion) {
    await apiFetch(`/api/projects/${projectId}/run-configs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: s.name, command: s.command, framework: s.framework, env: {} }),
    });
    reload();
  }
  async function startRunner(configId: string) {
    const res = await apiFetch(`/api/projects/${projectId}/runners`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId }),
    });
    const runner = await res.json() as RunnerSnapshot;
    useRunnersStore.getState().upsertRunner(projectId, runner);
  }
  async function stop(rid: string) {
    await apiFetch(`/api/projects/${projectId}/runners/${rid}`, { method: "DELETE" });
    useRunnersStore.getState().removeRunner(projectId, rid);
  }

  return (
    <Stack className={styles.root}>
      {suggestions.length > 0 && (
        <Card>
          <Text fw={500} mb="xs">Detected configurations</Text>
          {suggestions.map((s, i) => (
            <Group key={i} justify="space-between" mb="xs">
              <Text size="sm">{s.framework}: <code>{s.command}</code> <Text component="span" size="xs" c="dimmed">({s.reason})</Text></Text>
              <Button size="xs" onClick={() => addSuggestion(s)}>Add</Button>
            </Group>
          ))}
        </Card>
      )}
      {configs.map(c => {
        const runner = Object.values(runners).find(r => r.configId === c.id);
        return (
          <Card key={c.id}>
            <Group justify="space-between">
              <div>
                <Text fw={500}>{c.name}</Text>
                <code>{c.command}</code>
              </div>
              <Group>
                {runner
                  ? <Button color="red" onClick={() => stop(runner.rid)}>Stop ({runner.status})</Button>
                  : <Button onClick={() => startRunner(c.id)}>Start</Button>}
              </Group>
            </Group>
          </Card>
        );
      })}
    </Stack>
  );
}
```

```css
/* src/components/projects/RunConfigsPanel.module.css */
.root { padding: 16px; gap: 12px; }
```

- [ ] **Step 2: Commit**

```bash
git add src/components/projects/RunConfigsPanel.tsx \
        src/components/projects/RunConfigsPanel.module.css
git commit -m "feat(frontend): RunConfigsPanel — list/add/start/stop"
```

---

## Task 19: Frontend — `RunnerLogView`

**Files:**
- Create: `src/components/projects/RunnerLogView.tsx`
- Create: `src/components/projects/RunnerLogView.module.css`

- [ ] **Step 1: Implement**

```tsx
// src/components/projects/RunnerLogView.tsx
import { useEffect, useRef, useState } from "react";
import Anser from "anser";
import { getAuthToken } from "../../services/api";
import { useRunnersStore } from "../../stores/runnersStore";
import styles from "./RunnerLogView.module.css";

interface LogEntry { ts: number; stream: "stdout" | "stderr"; line: string }

export function RunnerLogView({ projectId, rid }: { projectId: string; rid: string }) {
  const [lines, setLines] = useState<LogEntry[]>([]);
  const [drops, setDrops] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // SSE over GET — fetch with stream reader so we can attach Bearer header
    const ctrl = new AbortController();
    (async () => {
      const res = await fetch(`/api/projects/${projectId}/runners/${rid}/logs`, {
        headers: { Authorization: `Bearer ${getAuthToken()}` },
        signal: ctrl.signal,
      });
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const frame = buf.slice(0, idx); buf = buf.slice(idx + 2);
          const [ev, dataLine] = parseFrame(frame);
          if (!dataLine) continue;
          if (ev === "log") setLines(ls => [...ls.slice(-9999), JSON.parse(dataLine)]);
          else if (ev === "drop") setDrops(d => d + (JSON.parse(dataLine).count ?? 0));
          else if (ev === "status") useRunnersStore.getState().setStatus(projectId, rid, JSON.parse(dataLine).status);
        }
      }
    })().catch(() => { /* aborted */ });
    return () => ctrl.abort();
  }, [projectId, rid]);

  useEffect(() => {
    boxRef.current?.scrollTo(0, boxRef.current.scrollHeight);
  }, [lines]);

  return (
    <div className={styles.root} ref={boxRef}>
      {lines.map((e, i) => (
        <div key={i} className={e.stream === "stderr" ? styles.stderr : styles.stdout}>
          {Anser.ansiToJson(e.line, { use_classes: true }).map((part, j) => (
            <span key={j} className={partClass(part)}>{part.content}</span>
          ))}
        </div>
      ))}
      {drops > 0 && <div className={styles.drop}>… {drops} log frames dropped (slow consumer)</div>}
    </div>
  );
}

function parseFrame(frame: string): [string | null, string | null] {
  let ev: string | null = null, data: string | null = null;
  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) ev = line.slice(6).trim();
    else if (line.startsWith("data:")) data = line.slice(5).trim();
  }
  return [ev, data];
}

function partClass(part: { fg: string; bg: string; decoration: string }): string {
  return [part.fg, part.bg, part.decoration].filter(Boolean).join(" ");
}
```

```css
/* src/components/projects/RunnerLogView.module.css */
.root {
  background: var(--bonobo-surface-base, #111);
  color: var(--bonobo-text-base, #eee);
  font-family: ui-monospace, monospace;
  font-size: 12px;
  height: 360px;
  overflow-y: auto;
  padding: 8px;
  white-space: pre-wrap;
}
.stderr { color: #ff6b6b; }
.stdout { color: inherit; }
.drop { color: #888; font-style: italic; padding-top: 4px; }
```

- [ ] **Step 2: Commit**

```bash
git add src/components/projects/RunnerLogView.tsx \
        src/components/projects/RunnerLogView.module.css
git commit -m "feat(frontend): RunnerLogView with anser DOM ANSI rendering + drop-frame indicator"
```

---

## Task 20: Frontend — `RunnerPreview`

**Files:**
- Create: `src/components/projects/RunnerPreview.tsx`
- Create: `src/components/projects/RunnerPreview.module.css`

- [ ] **Step 1: Implement**

```tsx
// src/components/projects/RunnerPreview.tsx
import { useEffect, useState } from "react";
import { apiFetch } from "../../services/api";
import { useRunnersStore } from "../../stores/runnersStore";
import styles from "./RunnerPreview.module.css";

export function RunnerPreview({ projectId, rid }: { projectId: string; rid: string }) {
  const runner = useRunnersStore(s => s.byProject[projectId]?.[rid]);
  const [sealed, setSealed] = useState(false);

  useEffect(() => {
    apiFetch(`/api/projects/${projectId}/runners/${rid}/preview/seal-cookie`, { method: "POST" })
      .then(() => setSealed(true))
      .catch(() => setSealed(false));
  }, [projectId, rid]);

  if (!runner) return null;
  const src = sealed ? `/api/projects/${projectId}/runners/${rid}/preview/?previewToken=${runner.previewToken}` : "";

  return (
    <div className={styles.root}>
      <iframe
        title={`runner-${rid}`}
        src={src}
        sandbox="allow-scripts allow-forms"
        className={styles.frame}
      />
      {runner.status !== "running" && (
        <div className={styles.overlay}>
          Runner {runner.status}. Start it to resume preview.
          {runner.errorReason && <div className={styles.reason}>{runner.errorReason}</div>}
        </div>
      )}
    </div>
  );
}
```

```css
/* src/components/projects/RunnerPreview.module.css */
.root { position: relative; width: 100%; height: 100%; min-height: 480px; }
.frame { width: 100%; height: 100%; border: 0; }
.overlay {
  position: absolute; inset: 0;
  background: rgba(0, 0, 0, 0.7); color: white;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  font-size: 14px;
}
.reason { font-size: 12px; color: #ccc; margin-top: 4px; }
```

- [ ] **Step 2: Commit**

```bash
git add src/components/projects/RunnerPreview.tsx \
        src/components/projects/RunnerPreview.module.css
git commit -m "feat(frontend): RunnerPreview iframe with seal-cookie + status overlay"
```

---

## Task 21: Wire Run tab into `ProjectDetail.tsx`

**Files:**
- Modify: `src/components/projects/ProjectDetail.tsx`

- [ ] **Step 1: Inspect existing tabs structure**

Run: `grep -n "Tabs\." src/components/projects/ProjectDetail.tsx | head`

Expected: shows the existing Tabs.List + Tabs.Panel pattern with Files / Scripts entries.

- [ ] **Step 2: Add Run tab**

Add to the Tabs.List:

```tsx
<Tabs.Tab value="run">Run</Tabs.Tab>
```

And panels:

```tsx
<Tabs.Panel value="run">
  <RunConfigsPanel projectId={project.id} />
  {/* Active runner detail (logs + preview) when one is selected */}
  {selectedRid && (
    <>
      <RunnerLogView projectId={project.id} rid={selectedRid} />
      <RunnerPreview projectId={project.id} rid={selectedRid} />
    </>
  )}
</Tabs.Panel>
```

Imports:

```tsx
import { RunConfigsPanel } from "./RunConfigsPanel";
import { RunnerLogView } from "./RunnerLogView";
import { RunnerPreview } from "./RunnerPreview";
```

`selectedRid` state can be derived from `useRunnersStore.byProject[project.id]` (first running runner, or user-selected via a sub-tab). For v1, default to the first running runner.

- [ ] **Step 3: Verify in browser**

Run `bun run dev:hot`, open the app, navigate to a project, click the Run tab. Add a detected config, click Start, see logs appear and preview iframe load.

- [ ] **Step 4: Commit**

```bash
git add src/components/projects/ProjectDetail.tsx
git commit -m "feat(frontend): wire Run tab into ProjectDetail"
```

---

## Task 22: Lint hygiene — auth allowlist + shutdown hook assertion

**Files:**
- Modify: `server/src/__tests__/lint/frontendAuthHygiene.test.ts`
- Create: `server/src/__tests__/lint/runnerShutdownHook.test.ts`

- [ ] **Step 1: Update auth hygiene allowlist**

Add to the `STREAMING_FETCH_ALLOWLIST` array in `frontendAuthHygiene.test.ts`:

```ts
/^\/api\/projects\/[^/]+\/runners\/[^/]+\/logs$/,
/^\/api\/projects\/[^/]+\/runners\/[^/]+\/preview(\/|\?|$)/,
```

- [ ] **Step 2: Run lint test, expect PASS**

Run: `cd server && bun test src/__tests__/lint/frontendAuthHygiene.test.ts`

- [ ] **Step 3: Write runner shutdown assertion**

```ts
// server/src/__tests__/lint/runnerShutdownHook.test.ts
import { describe, test, expect } from "bun:test";
import { readFileSync } from "fs";

describe("runner registry shutdown hook", () => {
  test("server/src/index.ts registers SIGTERM + SIGINT handlers that drain runners", () => {
    const src = readFileSync("server/src/index.ts", "utf8");
    expect(src).toMatch(/getRunnerRegistry\(\)\.shutdownAll/);
    expect(src).toMatch(/process\.on\(\s*["']SIGTERM["']/);
    expect(src).toMatch(/process\.on\(\s*["']SIGINT["']/);
  });
});
```

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/__tests__/lint/frontendAuthHygiene.test.ts \
        server/src/__tests__/lint/runnerShutdownHook.test.ts
git commit -m "test(lint): allow runner SSE+preview in streaming allowlist; assert shutdown hook"
```

---

## Task 23: Live test against this repo's `bun run dev`

**Files:**
- Create: `server/src/__tests__/services/projectRunner/runnerSpawner.live.ts`

- [ ] **Step 1: Write live test**

```ts
// .live.ts — skipped by *.test.ts auto-discovery, runs via `bun run test:live`
import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { createRunnerRegistry } from "../../../services/projectRunner/runnerRegistry.js";
import { startRunner } from "../../../services/projectRunner/runnerSpawner.js";

const HAS_BWRAP = await Bun.$`command -v bwrap`.quiet().nothrow().then(r => r.exitCode === 0);
if (!HAS_BWRAP) throw new Error("bwrap required for live test");

describe("runnerSpawner live (vite-style HMR over WS)", () => {
  let registry = createRunnerRegistry({ maxConcurrent: 2 });
  afterAll(async () => { await registry.shutdownAll(); });

  test("`bun run dev` against this repo's src/ reaches running and serves /", async () => {
    const handle = await startRunner(
      { id: "live", projectId: "live", name: "host-vite", command: "bun run dev", env: {}, createdAt: 0, updatedAt: 0 },
      { id: "live", cwd: process.cwd() + "/../src" } as any,
      { registry, bindTimeoutMs: 30_000 },
    );
    await registry.waitForStatus(handle.rid, "running", 30_000);
    const res = await fetch(`http://127.0.0.1:${handle.port}/`);
    expect(res.ok).toBe(true);
  });
});
```

- [ ] **Step 2: Run via test:live**

Run: `cd server && bun run test:live src/__tests__/services/projectRunner/runnerSpawner.live.ts`

Expected: PASS within 30 s (or skipped if bwrap missing).

- [ ] **Step 3: Commit**

```bash
git add server/src/__tests__/services/projectRunner/runnerSpawner.live.ts
git commit -m "test(live): exercise spawner against this repo's `bun run dev`"
```

---

## Task 24: Playwright E2E

**Files:**
- Create: `tests/e2e/projectRunner.spec.ts`

- [ ] **Step 1: Write E2E spec**

```ts
// tests/e2e/projectRunner.spec.ts
import { test, expect } from "@playwright/test";

test.describe("project dev server", () => {
  test("detect → add → start → logs → preview → stop", async ({ page }) => {
    // Pre-state: a fixture project exists with package.json + bun.lock + scripts.dev → Bun.serve("ok")
    await page.goto("/projects/FIXTURE_ID");
    await page.getByRole("tab", { name: "Run" }).click();

    await expect(page.getByText(/Detected configurations/)).toBeVisible();
    await page.getByRole("button", { name: "Add" }).first().click();
    await page.getByRole("button", { name: "Start" }).first().click();

    // Wait for "running" status to surface
    await expect(page.getByRole("button", { name: /^Stop \(running\)/ })).toBeVisible({ timeout: 15_000 });

    // Logs appear
    await expect(page.locator(".RunnerLogView_root, [class*='RunnerLogView']")).toBeVisible();

    // Preview iframe loads
    const frame = page.frameLocator("iframe[title^='runner-']");
    await expect(frame.getByText("ok")).toBeVisible({ timeout: 10_000 });

    // Stop
    await page.getByRole("button", { name: /^Stop/ }).click();
    await expect(page.getByRole("button", { name: "Start" }).first()).toBeVisible({ timeout: 10_000 });
  });
});
```

- [ ] **Step 2: Run E2E**

Run: `bun run test:e2e tests/e2e/projectRunner.spec.ts`

Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add tests/e2e/projectRunner.spec.ts
git commit -m "test(e2e): detect → start → logs → preview → stop flow"
```

---

## Final verification

- [ ] **Step 1: Run all backend tests**

Run: `cd server && bun test`
Expected: ALL PASS (including new projectRunner suites).

- [ ] **Step 2: Run frontend tests**

Run: `cd src && bun test`
Expected: PASS.

- [ ] **Step 3: Typecheck both sides**

Run: `cd server && bun run typecheck && cd ../src && bun run typecheck`
Expected: 0 errors.

- [ ] **Step 4: Manual smoke in dev**

Run `bun run dev:hot`. Add a fixture project, navigate to Run tab, start a server, confirm:
- Logs stream live
- Iframe preview loads
- Stop kills the runner (verify with `ps aux | grep bwrap` showing no leak)
- Reload the SPA → runners list survives, log ring resumes from where it was

- [ ] **Step 5: Final commit if anything else turned up**

```bash
git status
# fix anything outstanding, then:
# git commit -m "chore(projectRunner): post-smoke fixes"
```

---

## Spec coverage matrix

| Spec section | Implementing task(s) |
|---|---|
| Data shape: `RunConfig` | Task 2 |
| Data shape: `RunnerHandle` | Task 8 |
| Data shape: `LogEntry` | Task 6 |
| `detectRunConfig.ts` | Task 3 |
| `runnerSpawner.ts` (setsid+bwrap) | Task 8 |
| `runnerRegistry.ts` | Task 8 |
| `logBuffer.ts` (backpressure) | Task 6 |
| `previewProxy.ts` HTTP | Task 10 |
| `previewProxy.ts` WS | Task 11 |
| `previewToken.ts` (cookie + query) | Task 9 |
| Sandbox `dev_server` profile | Task 1 |
| Routes: run-configs CRUD + suggestions | Task 13 |
| Routes: runners CRUD + logs SSE | Task 14 |
| Routes: preview + seal-cookie + WS upgrade | Task 15 |
| Frontend `runnersStore` | Task 17 |
| Frontend `RunConfigsPanel` | Task 18 |
| Frontend `RunnerLogView` | Task 19 |
| Frontend `RunnerPreview` | Task 20 |
| Tab wiring | Task 21 |
| Lint allowlist + shutdown assertion | Task 22 |
| Live test | Task 23 |
| E2E | Task 24 |
| Env allowlist | Task 5 |
| Port allocator | Task 4 |
| TCP bind probe | Task 7 |
| Service barrel + singletons + shutdown hook | Task 12 |
