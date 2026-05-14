# Capabilities — Phase E Migration & Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the one-shot migration runner for legacy `data/network-hosts.json` → `hosts.json`, remove orphan UI store fields (`melmboxOnline`/`setMelmboxOnline`), correct the CLAUDE.md note about Mantine. Phase E closes the defensive upgrade path for operators who had a populated `network-hosts.json` but no env vars set.

**Architecture:** Migration runs once at boot (idempotent — short-circuits when `hosts.json` already has content). On success, renames `network-hosts.json` → `network-hosts.legacy.json` so it doesn't fire twice and operators have a rollback path for one release. Cleanup tasks are independent.

**Tech Stack:** Bun + TypeScript + `bun:test`. Phase A through C+1 merged on main (last commit `857b4ef`).

**Spec:** [`docs/superpowers/specs/2026-05-13-agents-host-agnostic-design.md`](../specs/2026-05-13-agents-host-agnostic-design.md) — §7 "One-shot migration" subsection.

---

## Conventions

- **Runtime:** Bun. ESM `.js` extensions.
- **Test framework:** `bun:test`.
- **Commits:** one per task. `feat(caps): <subject>` for new behavior; `chore(caps): ...` for cleanup; `docs: ...` for documentation.
- **No emojis in user-facing strings**.
- **TDD cycle per task:** test first, implement, run, commit.
- **Pre-existing baseline:** main HEAD `857b4ef`. Targeted suite: 415 green.

---

## Note on scope

Two items the spec calls for in "Phase E" already shipped earlier:

- **Env-var bootstrap** — shipped in Phase C (PC-1).
- **Health monitor** — shipped in Phase D (PD-2).
- **seedHostLocal** — shipped in Phase A (Task 10).

And `data/agent-config.json` is not in the repo (was never committed; only ever lived on operator disks via the deleted `agentConfigService.ts`). So nothing to delete there.

**Phase F** owns the literal-grep guard + the actual `MELMBOX_HOST` deletion sweep. Phase E is the migration + orphan cleanup.

---

## Task layout

3 tasks. Tight phase.

| # | Task | Effort |
|---|------|--------|
| 1 | One-shot migration runner (`network-hosts.json` → hosts) | medium |
| 2 | Remove `uiStore.melmboxOnline` orphans + CLAUDE.md correction | small |
| 3 | Final regression sweep | — |

---

## Task 1: One-shot migration runner

When `hosts.json` is empty AND `network-hosts.json` exists, translate the legacy host registry into `Host` records. Run once at boot. Idempotent.

**Files:**
- Create: `server/src/bootstrap/migrateNetworkHosts.ts` — the migration runner
- Modify: `server/src/bootstrap/initCapabilities.ts` — call the runner before `runEnvBootstrap`
- Test: `server/src/__tests__/bootstrap/migrateNetworkHosts.test.ts`

### Migration shape

Legacy `data/network-hosts.json`:

```jsonc
{
  "hosts": [
    {
      "id": "local",
      "label": "Local Workstation",
      "hostname": "localhost",
      "role": "workstation",
      "os": "...",
      "hardware": "...",
      "services": [
        { "name": "Ollama (local)", "port": 11434, "healthPath": "/api/tags" }
      ]
    },
    {
      "id": "melmbox",
      "label": "Melmbox",
      "hostname": "192.168.30.50",
      "role": "inference-server",
      "services": [
        { "name": "Ollama", "port": 11434, "healthPath": "/api/tags" },
        { "name": "Qdrant", "port": 6333, "healthPath": "/healthz", "apiSpecPath": "/openapi.json", "apiLabel": "Qdrant Vector DB API" },
        { "name": "Meilisearch", "port": 7700, "healthPath": "/health", "apiSpecPath": "/openapi.json", "apiLabel": "Meilisearch Search API" },
        { "name": "Crawl4AI", "port": 11235, "healthPath": "/health" },
        { "name": "ComfyUI (LTX-Video)", "port": 8188, "healthPath": "/system_stats" },
        { "name": "MeTube", "port": 8081 }
      ]
    }
  ]
}
```

Target `data/hosts.json` (Phase A shape):

```jsonc
{
  "version": 1,
  "hosts": [
    {
      "id": "host_local",  // special-cased to match HOST_LOCAL_ID
      "label": "Local Workstation",
      "hostname": "localhost",
      "createdAt": "<now>",
      "bootstrappedFromEnv": false,
      "services": [{ "providerId": "ollama", "port": 11434, "enabled": true, "auth": null }]
    },
    {
      "id": "host_melmbox",
      "label": "Melmbox",
      "hostname": "192.168.30.50",
      "createdAt": "<now>",
      "bootstrappedFromEnv": false,
      "services": [
        { "providerId": "ollama",       "port": 11434, "enabled": true, "auth": null },
        { "providerId": "qdrant",       "port": 6333,  "enabled": true, "auth": null },
        { "providerId": "meilisearch",  "port": 7700,  "enabled": true, "auth": null },
        { "providerId": "crawl4ai",     "port": 11235, "enabled": true, "auth": null },
        { "providerId": "comfyui",      "port": 8188,  "enabled": true, "auth": null },
        { "providerId": "metube",       "port": 8081,  "enabled": true, "auth": null }
      ]
    }
  ]
}
```

### Translation rules

Map legacy `service.name` → `providerId` via a lookup table:

```ts
const NAME_TO_PROVIDER: Record<string, string> = {
  "Ollama": "ollama",
  "Ollama (local)": "ollama",
  "Qdrant": "qdrant",
  "Meilisearch": "meilisearch",
  "Crawl4AI": "crawl4ai",
  "ComfyUI (LTX-Video)": "comfyui",
  "ComfyUI": "comfyui",
  "MeTube": "metube",
};
```

Services with names not in the table are skipped with a log warning (e.g. raidbox's "Gitea" — no provider).

Host id mapping:
- `id: "local"` → `host_local` (matches `HOST_LOCAL_ID` from PA-10's `seedHostLocal`)
- All others → `host_<id>` (e.g. `host_melmbox`)

After successful migration, RENAME the legacy file to `network-hosts.legacy.json` so the migration doesn't fire again. Don't delete it — operators may need to roll back.

### Boot ordering

In `initCapabilities`:

```ts
// Current order:
// 1. Side-effect import providers
// 2. assertCapabilityCoverage
// 3. Create host store + binding store
// 4. runEnvBootstrap (synthesize hosts from env vars when hosts.json empty)
// 5. seedHostLocal
// 6. Create breaker + resolver + monitor

// New order:
// 1. Side-effect import providers
// 2. assertCapabilityCoverage
// 3. Create host store + binding store
// 4. **migrateNetworkHosts**  ← new step
// 5. runEnvBootstrap
// 6. seedHostLocal
// 7. Create breaker + resolver + monitor
```

The migration runs BEFORE env-bootstrap so that operators with both env vars AND `network-hosts.json` get a deterministic outcome:
- Migration fires first (because `hosts.json` is empty): populates host store with legacy data.
- Env-bootstrap then short-circuits (because `hosts.json` is now non-empty).

If you prefer env-bootstrap to win when both are present, swap the order. The plan picks "migration wins" because operators with `network-hosts.json` likely want their existing topology preserved.

### Steps

**Step 1: Write the failing tests**

Create `server/src/__tests__/bootstrap/migrateNetworkHosts.test.ts`. 5 test cases:

1. No-op when `hosts.json` is non-empty (already populated).
2. No-op when legacy `network-hosts.json` doesn't exist.
3. Translates legacy registry: synthesizes hosts via the NAME_TO_PROVIDER table.
4. Renames legacy file to `.legacy.json` after success.
5. Skips legacy services with unknown names (logs warning).

Sample skeleton:

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateNetworkHosts } from "../../bootstrap/migrateNetworkHosts.js";
import { createHostStore } from "../../services/hosts/hostStore.js";

describe("migrateNetworkHosts", () => {
  let dir: string;
  let hostsPath: string;
  let legacyPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "migrate-"));
    hostsPath = join(dir, "hosts.json");
    legacyPath = join(dir, "network-hosts.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function legacyContent(): string {
    return JSON.stringify({
      hosts: [
        { id: "local", label: "Local", hostname: "localhost", role: "workstation",
          services: [{ name: "Ollama (local)", port: 11434 }] },
        { id: "melmbox", label: "Melmbox", hostname: "192.168.30.50", role: "inference-server",
          services: [
            { name: "Ollama", port: 11434 },
            { name: "Qdrant", port: 6333 },
            { name: "Crawl4AI", port: 11235 },
          ] },
      ],
    });
  }

  it("no-ops when hosts.json is non-empty", () => {
    const hosts = createHostStore(hostsPath);
    hosts.upsert({
      id: "preexisting", label: "X", hostname: "x", createdAt: "1", services: [],
    });
    writeFileSync(legacyPath, legacyContent());
    migrateNetworkHosts(hosts, legacyPath);
    expect(hosts.list()).toHaveLength(1);
    expect(hosts.list()[0]!.id).toBe("preexisting");
    expect(existsSync(legacyPath)).toBe(true); // not renamed
  });

  it("no-ops when network-hosts.json doesn't exist", () => {
    const hosts = createHostStore(hostsPath);
    migrateNetworkHosts(hosts, legacyPath);
    expect(hosts.list()).toHaveLength(0);
  });

  it("translates legacy registry: host_local + host_melmbox", () => {
    const hosts = createHostStore(hostsPath);
    writeFileSync(legacyPath, legacyContent());
    migrateNetworkHosts(hosts, legacyPath, () => "2026-05-14T00:00:00Z");
    const ids = hosts.list().map((h) => h.id).sort();
    expect(ids).toEqual(["host_local", "host_melmbox"]);
    const melmbox = hosts.get("host_melmbox")!;
    expect(melmbox.hostname).toBe("192.168.30.50");
    expect(melmbox.services.map((s) => s.providerId).sort()).toEqual(["crawl4ai", "ollama", "qdrant"]);
    expect(melmbox.bootstrappedFromEnv).toBe(false);
  });

  it("renames network-hosts.json to network-hosts.legacy.json after success", () => {
    const hosts = createHostStore(hostsPath);
    writeFileSync(legacyPath, legacyContent());
    migrateNetworkHosts(hosts, legacyPath, () => "2026-05-14T00:00:00Z");
    expect(existsSync(legacyPath)).toBe(false);
    expect(existsSync(legacyPath.replace(/\.json$/, ".legacy.json"))).toBe(true);
  });

  it("skips services with unknown names", () => {
    const hosts = createHostStore(hostsPath);
    writeFileSync(legacyPath, JSON.stringify({
      hosts: [{ id: "raidbox", label: "Raidbox", hostname: "192.168.20.2", role: "appliance",
        services: [
          { name: "Gitea", port: 3032 },        // unknown — skipped
          { name: "SearXNG MCP", port: 3000 },   // unknown — skipped
        ] }],
    }));
    migrateNetworkHosts(hosts, legacyPath, () => "1");
    const raidbox = hosts.get("host_raidbox");
    expect(raidbox).toBeDefined();
    expect(raidbox!.services).toEqual([]); // all services skipped
  });
});
```

**Step 2: Run to verify failure**

```bash
cd server && bun test src/__tests__/bootstrap/migrateNetworkHosts.test.ts
```

Expected: FAIL — `migrateNetworkHosts` not exported.

**Step 3: Implement**

Create `server/src/bootstrap/migrateNetworkHosts.ts`:

```ts
import { existsSync, renameSync, readFileSync } from "node:fs";
import { createLogger } from "../utils/logger.js";
import type { HostStore } from "../services/hosts/hostStore.js";
import type { Host, HostService } from "../services/hosts/types.js";
import { HOST_LOCAL_ID } from "../services/hosts/seedHostLocal.js";

const log = createLogger("caps:migration");

const NAME_TO_PROVIDER: Record<string, string> = {
  "Ollama": "ollama",
  "Ollama (local)": "ollama",
  "Qdrant": "qdrant",
  "Meilisearch": "meilisearch",
  "Crawl4AI": "crawl4ai",
  "ComfyUI (LTX-Video)": "comfyui",
  "ComfyUI": "comfyui",
  "MeTube": "metube",
};

interface LegacyService { name: string; port: number; }
interface LegacyHost { id: string; label: string; hostname: string; role?: string; services: LegacyService[]; }
interface LegacyRegistry { hosts: LegacyHost[]; }

/**
 * One-shot migration: translate legacy `data/network-hosts.json` into the
 * Phase A host store. Idempotent — short-circuits when:
 *   - hosts.json is non-empty (already migrated OR populated by env-bootstrap)
 *   - network-hosts.json doesn't exist
 *
 * On success, renames network-hosts.json → network-hosts.legacy.json so
 * the migration doesn't fire again and operators have a rollback path.
 */
export function migrateNetworkHosts(
  hosts: HostStore,
  legacyPath: string,
  now: () => string = () => new Date().toISOString(),
): void {
  if (hosts.list().length > 0) return;
  if (!existsSync(legacyPath)) return;

  let parsed: LegacyRegistry;
  try {
    parsed = JSON.parse(readFileSync(legacyPath, "utf-8")) as LegacyRegistry;
  } catch (err) {
    log.warn(`Failed to parse ${legacyPath}: ${(err as Error).message}`);
    return;
  }
  if (!parsed.hosts || !Array.isArray(parsed.hosts)) {
    log.warn(`${legacyPath} has no hosts array; skipping migration`);
    return;
  }

  let migratedCount = 0;
  for (const legacy of parsed.hosts) {
    const services: HostService[] = [];
    for (const s of legacy.services ?? []) {
      const providerId = NAME_TO_PROVIDER[s.name];
      if (!providerId) {
        log.debug(`Skipping legacy service "${s.name}" (no provider mapping)`);
        continue;
      }
      services.push({
        providerId,
        port: s.port,
        enabled: true,
        auth: null,
      });
    }
    const id = legacy.id === "local" ? HOST_LOCAL_ID : `host_${legacy.id}`;
    const host: Host = {
      id,
      label: legacy.label,
      hostname: legacy.hostname,
      createdAt: now(),
      bootstrappedFromEnv: false,
      services,
    };
    hosts.upsert(host);
    migratedCount++;
  }

  // Rename to .legacy.json so we don't fire again
  const legacyArchive = legacyPath.replace(/\.json$/, ".legacy.json");
  try {
    renameSync(legacyPath, legacyArchive);
    log.info(`Migrated ${migratedCount} hosts from network-hosts.json; renamed to ${legacyArchive}`);
  } catch (err) {
    log.warn(`Migration succeeded but failed to rename legacy file: ${(err as Error).message}`);
  }
}
```

**Step 4: Wire into `initCapabilities`**

Edit `server/src/bootstrap/initCapabilities.ts`. After the binding store is created and BEFORE `runEnvBootstrap`:

```ts
import { migrateNetworkHosts } from "./migrateNetworkHosts.js";

// ... inside initCapabilities, after creating hosts/bindings/history:
const legacyNetworkHostsPath = join(dataDir, "network-hosts.json");
migrateNetworkHosts(hosts, legacyNetworkHostsPath);

// Existing:
runEnvBootstrap({ hosts, bindings });
```

**Step 5: Run tests**

```bash
cd server && bun test src/__tests__/bootstrap/
```

Expected: PASS — all migration tests (5) + existing init tests (5+).

**Step 6: Commit**

```bash
git add server/src/bootstrap/migrateNetworkHosts.ts server/src/bootstrap/initCapabilities.ts server/src/__tests__/bootstrap/migrateNetworkHosts.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): one-shot network-hosts.json → hosts.json migration

When hosts.json is empty AND legacy network-hosts.json exists, parse
the registry and translate each host's services through NAME_TO_PROVIDER
into the new schema. host id "local" maps to HOST_LOCAL_ID; others
become host_<legacy-id>. Services with unknown names are skipped with
a log warning.

On success, network-hosts.json is renamed to network-hosts.legacy.json
so the migration doesn't fire twice and operators have a one-release
rollback path.

Runs in initCapabilities BEFORE runEnvBootstrap. If both legacy file
AND env vars exist, the migration wins (preserves the operator's prior
topology). Env-bootstrap then short-circuits because hosts.json is
non-empty.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Remove `uiStore.melmboxOnline` orphans + CLAUDE.md correction

`uiStore.melmboxOnline` was an orphan field after PD-7 deleted `useMelmboxStatus`. Two-line cleanup. Plus a one-line CLAUDE.md correction noting that the frontend uses `@bonobo/ui` (not Mantine 8).

**Files:**
- Modify: `src/stores/uiStore.ts`
- Modify: `CLAUDE.md`

### Steps

**Step 1: Verify the field is unused**

```bash
grep -RnE "melmboxOnline|setMelmboxOnline" src --include='*.ts' --include='*.tsx' 2>/dev/null
```

Expected: only `uiStore.ts` references (4 lines: type, type, default, action).

**Step 2: Remove the field + action from uiStore.ts**

Open `src/stores/uiStore.ts`. Delete the 4 lines:
- Line ~60: `melmboxOnline: boolean | null;` (interface field)
- Line ~198: `setMelmboxOnline: (online: boolean | null) => void;` (interface field)
- Line ~285: `melmboxOnline: null,` (default state)
- Line ~370: `setMelmboxOnline: (online) => set({ melmboxOnline: online }),` (action)

Use line context (5 lines before/after each) to make the edits unique.

**Step 3: Verify the frontend still typechecks**

```bash
cd src && bun run typecheck 2>&1 | tail -5
```

Expected: at-or-below baseline. If any consumer was secretly still reading `melmboxOnline`, the typecheck surfaces it — fix that consumer (likely `SmartCtxPill.tsx` if PD-7's migration was incomplete; verify it doesn't reference the field).

**Step 4: Update CLAUDE.md**

Find the line in `CLAUDE.md` that says "Mantine 8" in the context of the frontend stack. From PD-9's note, the codebase migrated to `@bonobo/ui`-only — Mantine isn't in `src/package.json` anymore.

```bash
grep -n "Mantine 8\|Mantine\b" CLAUDE.md | head -5
```

Update the mention(s). Likely change "React 19 + Mantine 8 + Vite 6" to "React 19 + `@bonobo/ui` + Vite 6" (or similar — match the surrounding context).

**Step 5: Commit**

```bash
git add src/stores/uiStore.ts CLAUDE.md
git commit -m "$(cat <<'EOF'
chore(caps): remove orphan uiStore.melmboxOnline + correct CLAUDE.md

The melmboxOnline / setMelmboxOnline fields were orphaned by PD-7
when SmartCtxPill stopped writing to the store. No remaining
consumers — delete the 4 lines.

CLAUDE.md's frontend stack note updated: the codebase now uses
@bonobo/ui (Mantine was removed earlier; PD-9 surfaced the
discrepancy when AddHostWizard needed a Stepper).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Final regression sweep

Verification only. No commit.

### Steps

- [ ] **Step 1: Full Phase A-E targeted suite**

```bash
cd server && bun test src/__tests__/services/capabilities/ src/__tests__/services/hosts/ src/__tests__/services/providers/ src/__tests__/services/agents/ src/__tests__/services/summarizer/ src/__tests__/services/knowledge/ src/__tests__/services/search/ src/__tests__/bootstrap/ src/__tests__/routes/agents.test.ts src/__tests__/routes/hosts.test.ts src/__tests__/routes/capabilities.test.ts src/__tests__/routes/hostHealthSse.test.ts src/services/hosts/__tests__/ 2>&1 | tail -7
```

Expected: 415 (pre-Phase-E baseline) + 5 new migration tests = ~420. All green.

- [ ] **Step 2: Frontend typecheck**

```bash
cd src && bun run typecheck 2>&1 | tail -5
```

Expected: at-or-below baseline (the one pre-existing RunnerLogView error).

- [ ] **Step 3: Boot smoke with migration**

Set up a fresh data dir with only `network-hosts.json` (no `hosts.json`):

```bash
cd /tmp && rm -rf caps-e-smoke && mkdir caps-e-smoke && cp /home/ishevchenko/bonobo-terminal/server/data/network-hosts.json caps-e-smoke/network-hosts.json 2>/dev/null || true
ls caps-e-smoke/
cd /home/ishevchenko/bonobo-terminal/.claude/worktrees/caps-phase-e
cd server && CAPABILITIES_BOOT_GATE=1 CAPABILITIES_DATA_DIR=/tmp/caps-e-smoke PORT=3098 timeout 5s bun src/index.ts 2>&1 | head -15
```

Expected output: log line like `Migrated 2 hosts from network-hosts.json; renamed to /tmp/caps-e-smoke/network-hosts.legacy.json`.

Verify: `ls /tmp/caps-e-smoke/` → should show `hosts.json` AND `network-hosts.legacy.json` (no `network-hosts.json`).

Clean up: `rm -rf /tmp/caps-e-smoke`.

- [ ] **Step 4: Boot smoke (default path)**

```bash
cd server && timeout 5s bun src/index.ts 2>&1 | head -15
```

Expected: server boots normally; no migration logs (default `data/` already has `hosts.json` from earlier boots OR doesn't need migration).

- [ ] **Step 5: No commit needed.** If anything fails, fix at the offending task.

---

## Phase E Exit Criteria

When all 3 tasks complete:

1. `bootstrap/migrateNetworkHosts.ts` exists and is tested.
2. `initCapabilities` calls the migration runner before `runEnvBootstrap`.
3. `uiStore.melmboxOnline` and `setMelmboxOnline` are deleted.
4. CLAUDE.md no longer claims Mantine 8.
5. Phase A-E targeted suite: ~420 tests / 0 fail.
6. Fresh data dir with only `network-hosts.json` boots cleanly → migration runs → hosts.json + network-hosts.legacy.json on disk.

Phase F (literal deletion sweep) is now the final phase.
