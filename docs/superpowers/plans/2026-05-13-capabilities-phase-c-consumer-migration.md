# Capabilities — Phase C Consumer Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate the three production consumers that have Phase B providers (`visionAgent`, `researchAgentService`, `summarizer`) off `MELMBOX_HOST` and onto the capability resolver. Ship an env-var bootstrap so the dev box (which has `VISION_OLLAMA_URL`, `RESEARCH_AGENT_URL`, etc. set) auto-synthesizes a host + bindings on first boot, preserving identical behavior. Fresh installs (no env vars) gracefully degrade: each migrated consumer returns null when its capability is unbound. After this phase, `agentConfigService.ts` is deleted, the `/api/agents` route becomes a shape adapter reading from the new stores, and the Settings UI is the only thing left to wire (Phase D).

**Architecture:** Behavior-preserving migration. A new `bootstrap/envBootstrap.ts` synthesizes one `Host` record from env vars (with `bootstrappedFromEnv: true`) and seeds bindings for `vision`, `summarize`, `summarize.fast`, `research`. `initCapabilities` runs env-bootstrap before `assertCapabilityCoverage`, then auto-enables the subsystem when `hosts.json` (post-bootstrap) is non-empty — eliminating the manual `CAPABILITIES_BOOT_GATE=1` requirement for operators with env vars set. The three consumers each replace ~150-200 lines of HTTP/auth/fallback code with `tryGetClient(...)` + null-fallback. `agentConfigService.ts` is deleted in the last task once nothing references it. `/api/agents` becomes a thin shape adapter so the existing AgentsPanel keeps working until Phase D replaces it.

**Tech Stack:** Bun 1.3 + TypeScript + `bun:test`. Phase A + B are merged on main as of commit `cc1f548`. No new dependencies.

**Spec:** [`docs/superpowers/specs/2026-05-13-agents-host-agnostic-design.md`](../specs/2026-05-13-agents-host-agnostic-design.md) — §5 (consumer migration table), §7 (env-var bootstrap), §10 (API changes). Phase C implements the **§11 "Migrate the four 'agent' consumers"** entry of the roadmap.

---

## Conventions

- **Runtime:** Bun. ESM imports use `.js` extension for local files.
- **Test framework:** `bun:test`. Run a single file with `cd server && bun test src/__tests__/path/to/file.test.ts`. Run the server suite with `cd server && bun test`.
- **Test location:** mirror source under `server/src/__tests__/`.
- **Determinism:** inject `now` / `getEnv` getters when behavior depends on environment. Don't read `process.env` directly inside testable functions — accept an `env` parameter that defaults to `process.env`.
- **Commits:** one commit per task. Use `feat(caps):` for new behavior, `refactor(caps):` for migrations that don't change behavior, `test(caps):` for test-only commits. Co-author footer: `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`.
- **No emojis in user-facing strings**.
- **TDD cycle per task:** write the failing test → run it (verify fail) → implement → run again (verify pass) → commit.
- **Pre-existing baseline:** worktree base is `cc1f548` (main after Phase B merge). ~5 pre-existing typecheck errors in `services/projectRunner/*` are unrelated. Phase A+B together ship 94 tests, all green.
- **Behavior-preservation invariant:** on the dev box (env vars set), each consumer's behavior MUST be identical to today (verified by passing the existing test:live suite when run). On fresh install (no env vars), each consumer MUST gracefully return null without surfacing a stack trace.

---

## File Map

### Backend — create

| File | Responsibility |
|------|---------------|
| `server/src/bootstrap/envBootstrap.ts` | `runEnvBootstrap(hosts, bindings, env)` — synthesize one host + bindings from env vars when hosts.json is empty |
| `server/src/__tests__/bootstrap/envBootstrap.test.ts` | Bootstrap test: fixture env vars produce expected host + bindings |
| `server/src/__tests__/services/agents/visionAgent.migrated.test.ts` | Verify migrated visionAgent calls resolver and gracefully degrades when unbound |
| `server/src/__tests__/services/agents/researchAgentService.migrated.test.ts` | Verify migrated research agent calls resolver per-round |
| `server/src/__tests__/services/summarizer/summarizer.migrated.test.ts` | Verify migrated summarizer hits the right capability per call shape |

### Backend — modify

| File | Change |
|------|--------|
| `server/src/bootstrap/initCapabilities.ts` | After loading stores, call `runEnvBootstrap`. After bootstrap, if `hostStore.list().length > 0`, treat the subsystem as enabled (auto-gate). Remove the strict `CAPABILITIES_BOOT_GATE !== "1"` check; replace with an OR: either `CAPABILITIES_BOOT_GATE === "1"` OR `hosts.json` (or env vars that bootstrap into hosts) imply enabled. |
| `server/src/services/agents/visionAgent.ts` | Replace `MELMBOX_HOST` + remote-vision-preset scan with `tryGetClient("vision")`. Drop the `RemoteServiceClient` class, drop ~150 lines of HTTP/auth/fallback logic. ~30 lines remain. |
| `server/src/services/agents/researchAgentService.ts` | Replace per-round LLM call with `getClient("research").chat(...)`. Drop the two-URL fallback chain (one chat client now; the resolver picks the right provider). Keep the multi-round tool-call loop. Drop the second `RemoteServiceClient` instance. |
| `server/src/services/summarizer/index.ts` | `summarizeMessages` calls `getClient("summarize").summarize(...)`. `summarizeText` uses `getClient("summarize.fast")` for short inputs, `getClient("summarize")` for long. Both return null on failure (matches existing contract). |
| `server/src/services/summarizer/localGranite.ts` | Keep — its lifecycle (auto-start, idle shutdown) and the local-only Granite call are still useful as the implementation behind the `summarize.fast` capability. Just ensure it's no longer directly imported by `index.ts`. Or: optionally fold into ollama's localRuntime — judgment call documented in the task. |
| `server/src/routes/models/agents/agents.ts` | Rewrite as a shape adapter: read from `bindingStore` + `hostStore`, render the legacy `agents` JSON shape so the existing AgentsPanel keeps working until Phase D replaces it. |

### Backend — delete

| File | Reason |
|------|--------|
| `server/src/services/summarizer/melmboxQwen.ts` | Subsumed by `getClient("summarize")` (ollama provider). |
| `server/src/services/agents/agentConfigService.ts` | `AGENT_DEFS` no longer needed; bindings replace it. `/api/agents` reads from `bindingStore` directly. |
| `server/src/__tests__/services/summarizer/melmboxQwen.test.ts` (if it exists) | Verify before deleting. |

### Backend — leave untouched

| File | Reason |
|------|--------|
| `server/src/config/networkRegistry.ts` (`MELMBOX_HOST`) | Still referenced by `services/knowledge/clients/qdrantStore.ts` and `services/search/meilisearchClient.ts`. Those wait for Phase B+1 providers. Deletion of `MELMBOX_HOST` itself happens in Phase F. |
| `server/src/services/agents/mermaidAgentService.ts` | Out of scope for Phase C. The mermaid agent is its own capability candidate; can be migrated in a follow-up. |
| `server/src/tools/video/*`, `tools/download/youtubeDispatch.ts` | Wait for Phase B+1 providers (comfyui, metube). |

---

## Task 1: Env-var bootstrap

Synthesize a `Host` record + bindings from common env vars when `hosts.json` is empty. Behavior-preserving for the dev box: existing env vars (`VISION_OLLAMA_URL`, `RESEARCH_AGENT_URL`, `LOCAL_OLLAMA_URL`, etc.) drive the bootstrap to recreate the dev host without operator action.

**Files:**
- Create: `server/src/bootstrap/envBootstrap.ts`
- Test: `server/src/__tests__/bootstrap/envBootstrap.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/bootstrap/envBootstrap.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runEnvBootstrap } from "../../bootstrap/envBootstrap.js";
import { createHostStore } from "../../services/hosts/hostStore.js";
import { createBindingStore } from "../../services/hosts/bindingStore.js";
import { createBindingHistory } from "../../services/hosts/bindingHistory.js";

describe("runEnvBootstrap", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "envboot-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function freshStores() {
    const hostsPath = join(dir, "hosts.json");
    const bindingsPath = join(dir, "bindings.json");
    const historyPath = join(dir, "history.json");
    const hosts = createHostStore(hostsPath);
    const history = createBindingHistory(historyPath);
    const bindings = createBindingStore({ bindingsPath, history, now: () => "1" });
    return { hosts, bindings, history };
  }

  it("does nothing when host store is non-empty", () => {
    const { hosts, bindings } = freshStores();
    hosts.upsert({ id: "preexisting", label: "X", hostname: "x", createdAt: "1", services: [] });
    const env = { VISION_OLLAMA_URL: "http://example.com:11434" };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    expect(hosts.list()).toHaveLength(1);
    expect(hosts.list()[0]!.id).toBe("preexisting");
    expect(bindings.getAll()).toEqual({});
  });

  it("does nothing when no relevant env vars are set", () => {
    const { hosts, bindings } = freshStores();
    runEnvBootstrap({ hosts, bindings, env: {}, now: () => "1" });
    expect(hosts.list()).toHaveLength(0);
    expect(bindings.getAll()).toEqual({});
  });

  it("synthesizes a host from VISION_OLLAMA_URL with vision binding", () => {
    const { hosts, bindings } = freshStores();
    const env = {
      VISION_OLLAMA_URL: "http://nas.example:11434",
      VISION_MODEL: "qwen2.5-vl:7b",
    };
    runEnvBootstrap({ hosts, bindings, env, now: () => "2026-05-13T00:00:00Z" });
    expect(hosts.list()).toHaveLength(1);
    const h = hosts.list()[0]!;
    expect(h.hostname).toBe("nas.example");
    expect(h.bootstrappedFromEnv).toBe(true);
    expect(h.services.find((s) => s.providerId === "ollama")?.port).toBe(11434);
    expect(bindings.get("vision")).toEqual({
      hostId: h.id, providerId: "ollama", model: "qwen2.5-vl:7b",
    });
  });

  it("merges multiple env vars sharing a hostname into one host", () => {
    const { hosts, bindings } = freshStores();
    const env = {
      VISION_OLLAMA_URL: "http://nas.example:11434",
      VISION_MODEL: "qwen2.5-vl:7b",
      RESEARCH_AGENT_MELMBOX_URL: "http://nas.example:11434",
      RESEARCH_AGENT_MELMBOX_MODEL: "qwen3:8b-q4_K_M",
    };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    expect(hosts.list()).toHaveLength(1);
    expect(bindings.get("vision")?.model).toBe("qwen2.5-vl:7b");
    expect(bindings.get("research")?.model).toBe("qwen3:8b-q4_K_M");
  });

  it("creates a separate localhost host for LOCAL_OLLAMA_URL", () => {
    const { hosts, bindings } = freshStores();
    const env = {
      LOCAL_OLLAMA_URL: "http://localhost:11434",
      LOCAL_SUMMARIZER_MODEL: "granite4:350m",
      RESEARCH_AGENT_URL: "http://localhost:11434",
      RESEARCH_AGENT_MODEL: "qwen3:1.7b",
    };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    // localhost + one other host? In this test there's only localhost.
    expect(hosts.list().map((h) => h.hostname)).toEqual(["localhost"]);
    expect(bindings.get("summarize.fast")?.model).toBe("granite4:350m");
    expect(bindings.get("research")?.model).toBe("qwen3:1.7b");
  });

  it("handles VISION_OLLAMA_URL without a model fallback gracefully", () => {
    const { hosts, bindings } = freshStores();
    const env = { VISION_OLLAMA_URL: "http://x:11434" };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    expect(hosts.list()).toHaveLength(1);
    // Without VISION_MODEL set, default to "gemma3:4b" (existing AGENT_DEFS default).
    expect(bindings.get("vision")?.model).toBe("gemma3:4b");
  });

  it("ignores malformed URLs", () => {
    const { hosts, bindings } = freshStores();
    const env = { VISION_OLLAMA_URL: "not a url" };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    expect(hosts.list()).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/bootstrap/envBootstrap.test.ts`
Expected: FAIL — `runEnvBootstrap` not exported.

- [ ] **Step 3: Implement runEnvBootstrap**

Create `server/src/bootstrap/envBootstrap.ts`:

```ts
import type { HostStore } from "../services/hosts/hostStore.js";
import type { BindingStore } from "../services/hosts/bindingStore.js";
import type { Host } from "../services/hosts/types.js";
import type { CapabilityId, BindingRecord } from "../services/capabilities/types.js";

export interface EnvBootstrapOptions {
  hosts: HostStore;
  bindings: BindingStore;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  now?: () => string;
}

interface EnvBinding {
  /** Env var holding the URL. */
  urlEnv: string;
  /** Env var holding the model id (optional; we have a default). */
  modelEnv: string;
  /** Default model id when modelEnv is unset. Mirrors current AGENT_DEFS. */
  defaultModel: string;
  /** Capability to bind. */
  capability: CapabilityId;
  /** Provider id. */
  providerId: string;
}

/** Mirrors the AGENT_DEFS table in the legacy agentConfigService.ts. */
const ENV_BINDINGS: EnvBinding[] = [
  { urlEnv: "VISION_OLLAMA_URL",          modelEnv: "VISION_MODEL",                   defaultModel: "gemma3:4b",          capability: "vision",          providerId: "ollama" },
  { urlEnv: "RESEARCH_AGENT_URL",         modelEnv: "RESEARCH_AGENT_MODEL",           defaultModel: "qwen3:1.7b",         capability: "research",        providerId: "ollama" },
  { urlEnv: "RESEARCH_AGENT_MELMBOX_URL", modelEnv: "RESEARCH_AGENT_MELMBOX_MODEL",   defaultModel: "qwen3:8b-q4_K_M",    capability: "research",        providerId: "ollama" },
  { urlEnv: "LOCAL_OLLAMA_URL",           modelEnv: "LOCAL_SUMMARIZER_MODEL",         defaultModel: "granite4:350m",      capability: "summarize.fast",  providerId: "ollama" },
  // Heuristic: SUMMARIZER_MODEL is typically a melmbox-style model; if present,
  // bind to its URL (which may be the same as VISION_OLLAMA_URL).
  { urlEnv: "VISION_OLLAMA_URL",          modelEnv: "SUMMARIZER_MODEL",               defaultModel: "qwen3:8b-q4_K_M",    capability: "summarize",       providerId: "ollama" },
];

function safeParseUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  try { return new URL(raw); } catch { return null; }
}

function isoNow(): string { return new Date().toISOString(); }

export function runEnvBootstrap(opts: EnvBootstrapOptions): void {
  if (opts.hosts.list().length > 0) return;

  const env = opts.env ?? process.env;
  const now = opts.now ?? isoNow;

  // First pass: build a hostname → host draft, accumulating services.
  const byHostname = new Map<string, Host>();
  const pendingBindings: Array<{ capability: CapabilityId; binding: BindingRecord }> = [];

  for (const def of ENV_BINDINGS) {
    const url = safeParseUrl(env[def.urlEnv]);
    if (!url) continue;
    const hostname = url.hostname;
    const port = Number(url.port) || 11434;
    let host = byHostname.get(hostname);
    if (!host) {
      host = {
        id: `host_${hostname.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
        label: hostname,
        hostname,
        createdAt: now(),
        bootstrappedFromEnv: true,
        services: [],
      };
      byHostname.set(hostname, host);
    }
    if (!host.services.some((s) => s.providerId === def.providerId && s.port === port)) {
      host.services.push({ providerId: def.providerId, port, enabled: true, auth: null });
    }
    const model = env[def.modelEnv] ?? def.defaultModel;
    // If the same capability is bound twice across env vars, the LAST wins
    // (so RESEARCH_AGENT_MELMBOX_URL overrides RESEARCH_AGENT_URL for "research"
    // — matches the existing AGENT_DEFS ordering which lists melmbox as the
    // higher-priority research source on this box).
    pendingBindings.push({
      capability: def.capability,
      binding: { hostId: host.id, providerId: def.providerId, model },
    });
  }

  // Persist hosts.
  for (const h of byHostname.values()) opts.hosts.upsert(h);

  // Persist bindings (later wins — matches the LAST-WRITE-WINS comment above).
  for (const { capability, binding } of pendingBindings) {
    opts.bindings.set(capability, binding);
  }
}
```

- [ ] **Step 4: Run test to verify pass**

Run: `cd server && bun test src/__tests__/bootstrap/envBootstrap.test.ts`
Expected: 7 pass / 0 fail.

- [ ] **Step 5: Commit**

```bash
git add server/src/bootstrap/envBootstrap.ts server/src/__tests__/bootstrap/envBootstrap.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): env-var bootstrap for host store

Synthesizes hosts + bindings from common env vars (VISION_OLLAMA_URL,
RESEARCH_AGENT_URL, LOCAL_OLLAMA_URL, etc.) when hosts.json is empty.
The dev box (which has these env vars already set) auto-recreates the
melmbox+localhost host pair without operator action. Fresh installs
(no env vars) leave hosts.json empty; consumers gracefully degrade.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Wire bootstrap + auto-enable gate

`initCapabilities` should run `runEnvBootstrap` AFTER loading the stores. Subsystem becomes "active" when `CAPABILITIES_BOOT_GATE=1` OR `hosts.json` is non-empty (post-bootstrap). This way the operator on the dev box (env vars set) gets the subsystem on by default after this commit, while operators on fresh installs stay opt-in.

**Files:**
- Modify: `server/src/bootstrap/initCapabilities.ts`
- Modify: `server/src/__tests__/bootstrap/initCapabilities.test.ts`

- [ ] **Step 1: Add new tests to initCapabilities.test.ts**

Append to `server/src/__tests__/bootstrap/initCapabilities.test.ts`:

```ts
it("auto-enables when env vars synthesize a host", async () => {
  process.env.CAPABILITIES_DATA_DIR = dir;
  // No CAPABILITIES_BOOT_GATE set.
  process.env.VISION_OLLAMA_URL = "http://localhost:11434";
  process.env.VISION_MODEL = "gemma3:4b";
  try {
    await initCapabilities(log);
    // hosts.json should exist with the synthesized host
    expect(existsSync(join(dir, "hosts.json"))).toBe(true);
    const txt = await Bun.file(join(dir, "hosts.json")).text();
    expect(txt).toContain("localhost");
    expect(txt).toContain("bootstrappedFromEnv");
  } finally {
    delete process.env.VISION_OLLAMA_URL;
    delete process.env.VISION_MODEL;
  }
});

it("stays disabled when neither gate nor env vars are set", async () => {
  process.env.CAPABILITIES_DATA_DIR = dir;
  // No CAPABILITIES_BOOT_GATE and no relevant env vars.
  await initCapabilities(log);
  expect(existsSync(join(dir, "hosts.json"))).toBe(false);
});
```

Note: the test `is a no-op when CAPABILITIES_BOOT_GATE is not 1` from Phase A needs adjustment — its premise (no env vars + no gate → no-op) is still true, but the test should be sanity-checked to ensure no other VISION_*/RESEARCH_*/LOCAL_* env vars are set in the test environment. Either:

a) Explicitly `delete process.env.VISION_OLLAMA_URL` etc. in `beforeEach`, OR
b) Leave the test alone and trust that CI doesn't have those vars set.

Recommend option (a) for robustness. Update the existing `beforeEach`:

```ts
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "init-"));
  _resetCapabilitiesForTesting();
  // Clean any env vars that could trigger env-var bootstrap.
  for (const k of [
    "VISION_OLLAMA_URL", "VISION_MODEL",
    "RESEARCH_AGENT_URL", "RESEARCH_AGENT_MODEL",
    "RESEARCH_AGENT_MELMBOX_URL", "RESEARCH_AGENT_MELMBOX_MODEL",
    "LOCAL_OLLAMA_URL", "LOCAL_SUMMARIZER_MODEL", "SUMMARIZER_MODEL",
  ]) {
    delete process.env[k];
  }
});
```

- [ ] **Step 2: Update initCapabilities.ts to call env-bootstrap and relax the gate**

Edit `server/src/bootstrap/initCapabilities.ts`. The key change is in the "should we run?" decision and a new step in the run sequence.

Replace the function with:

```ts
import { join } from "node:path";
import { createLogger } from "../utils/logger.js";
import {
  assertCapabilityCoverage,
  createBreaker,
  createResolver,
  type Resolver,
} from "../services/capabilities/index.js";
import {
  createHostStore, createBindingStore, createBindingHistory,
  seedHostLocal,
} from "../services/hosts/index.js";
import { _resetProvidersForTesting } from "../services/providers/registry.js";
import { runEnvBootstrap } from "./envBootstrap.js";

type Log = ReturnType<typeof createLogger>;

const DEFAULT_DATA_DIR = new URL("../../data", import.meta.url).pathname;

const ENV_VARS_THAT_BOOTSTRAP = [
  "VISION_OLLAMA_URL",
  "RESEARCH_AGENT_URL", "RESEARCH_AGENT_MELMBOX_URL",
  "LOCAL_OLLAMA_URL", "SUMMARIZER_MODEL",
];

interface CapabilitiesRuntime {
  resolver: Resolver;
}

let runtime: CapabilitiesRuntime | null = null;

export function getCapabilitiesRuntime(): CapabilitiesRuntime {
  if (!runtime) throw new Error("Capabilities runtime not initialized");
  return runtime;
}

/** Decide whether the capabilities subsystem should run on this boot.
 *  Returns true if:
 *    - CAPABILITIES_BOOT_GATE=1 (explicit opt-in), OR
 *    - hosts.json already exists with non-empty content, OR
 *    - any ENV_VARS_THAT_BOOTSTRAP is set (env-bootstrap will populate hosts.json). */
function shouldEnable(hostsFileExistsNonEmpty: boolean): boolean {
  if (process.env.CAPABILITIES_BOOT_GATE === "1") return true;
  if (hostsFileExistsNonEmpty) return true;
  return ENV_VARS_THAT_BOOTSTRAP.some((k) => process.env[k]);
}

export async function initCapabilities(log: Log): Promise<void> {
  const dataDir = process.env.CAPABILITIES_DATA_DIR ?? DEFAULT_DATA_DIR;
  const hostsPath = join(dataDir, "hosts.json");
  const bindingsPath = join(dataDir, "capability-bindings.json");
  const historyPath = join(dataDir, "binding-history.json");

  // Load stores up-front so we can inspect whether hosts.json exists with content.
  const hosts = createHostStore(hostsPath);
  const hadHostsAtBoot = hosts.list().length > 0;

  if (!shouldEnable(hadHostsAtBoot)) {
    log.debug("Capabilities subsystem skipped (no gate, no hosts.json, no env vars)");
    return;
  }

  // Side-effect import — registers built-in providers. Skip gate is for tests.
  if (process.env.CAPABILITIES_SKIP_PROVIDERS !== "1") {
    await import("../services/providers/index.js");
  }

  assertCapabilityCoverage();

  const history = createBindingHistory(historyPath);
  const bindings = createBindingStore({ bindingsPath, history });

  // Env-var bootstrap: only fires when hosts.json was empty.
  runEnvBootstrap({ hosts, bindings });

  seedHostLocal(hosts);

  const breaker = createBreaker();
  const resolver = createResolver({ hosts, bindings, breaker });

  runtime = { resolver };
  log.info(
    `Capabilities subsystem initialized (hosts=${hosts.list().length}, bindings=${Object.keys(bindings.getAll()).length})`,
  );
}

export function _resetCapabilitiesForTesting(): void {
  runtime = null;
  _resetProvidersForTesting();
}
```

Key changes:
- `shouldEnable()` returns true on gate=1, OR hosts.json non-empty, OR any of the bootstrap-triggering env vars set.
- `hosts` is constructed BEFORE the gate check (we need to know whether it's empty for the decision). This is safe — constructing a `HostStore` for a non-existent file just initializes to the empty default; no I/O on load.
- After deciding to run: import providers, assert coverage, create the binding store, run env-bootstrap, seed host_local, build the resolver.

- [ ] **Step 3: Run tests**

Run: `cd server && bun test src/__tests__/bootstrap/initCapabilities.test.ts`
Expected: 5 pass / 0 fail (3 from Phase A + 2 new).

NOTE: the Phase A test `is a no-op when CAPABILITIES_BOOT_GATE is not 1` may need the `beforeEach` cleanup of bootstrap env vars to keep passing. Add the cleanup as described in Step 1.

- [ ] **Step 4: Run full Phase A+B+C-so-far test surface**

Run: `cd server && bun test src/__tests__/services/capabilities/ src/__tests__/services/hosts/ src/__tests__/services/providers/ src/__tests__/bootstrap/ 2>&1 | tail -5`
Expected: 96+ pass / 0 fail (94 from A+B + 2 new initCapabilities tests + 7 envBootstrap = 103).

- [ ] **Step 5: Commit**

```bash
git add server/src/bootstrap/initCapabilities.ts server/src/__tests__/bootstrap/initCapabilities.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): auto-enable subsystem when env vars or hosts.json present

initCapabilities() now runs when ANY of:
  - CAPABILITIES_BOOT_GATE=1 (explicit opt-in)
  - hosts.json exists with content
  - VISION_OLLAMA_URL / RESEARCH_AGENT_URL / LOCAL_OLLAMA_URL / etc. set

This is the Phase C behavior-preservation hook: the dev box (env vars
already set) gets the subsystem on automatically post-Phase-C, while
fresh installs (no env vars, no hosts.json) stay opt-in until Phase D's
wizard ships.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Migrate `visionAgent.ts`

Replace the current ~257-line `visionAgent.ts` (with `RemoteServiceClient` + remote-vision-preset fallback) with a thin wrapper around `tryGetClient("vision")`. Behavior: on dev box (vision bound via env-bootstrap), identical to today. On fresh install, returns null (existing graceful-degrade contract).

**Files:**
- Modify: `server/src/services/agents/visionAgent.ts`
- Create: `server/src/__tests__/services/agents/visionAgent.migrated.test.ts`
- Delete: any tests that depend on the old `RemoteServiceClient`-based class (verify before deleting)

- [ ] **Step 1: Verify existing tests**

Run: `find server/src/__tests__/services/agents -name "*.test.ts" | xargs ls -la 2>&1`
Inspect what tests exist for `visionAgent`. If a test file exists, read it to understand the contract. We need to preserve the public surface: `visionAgent.analyzeImage(imagePath, prompt, maxTokens?, signal?) → Promise<string | null>`.

- [ ] **Step 2: Write the migrated test**

Create `server/src/__tests__/services/agents/visionAgent.migrated.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import { ollamaProvider } from "../../../services/providers/ollama/provider.js";
import { setVisionResolver, visionAgent } from "../../../services/agents/visionAgent.js";

let server: ReturnType<typeof Bun.serve>;
let dir: string;
let imgPath: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/chat/completions") {
        return Response.json({
          choices: [{ message: { content: "ok-content" }, finish_reason: "stop" }],
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  dir = mkdtempSync(join(tmpdir(), "vision-migrate-"));
  imgPath = join(dir, "x.png");
  writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4E, 0x47]));
});
afterAll(() => {
  server.stop();
  rmSync(dir, { recursive: true, force: true });
  setVisionResolver(null);
});

beforeEach(() => _resetProvidersForTesting());

function buildResolver(opts: { bound: boolean }) {
  const tmp = mkdtempSync(join(tmpdir(), "vmstore-"));
  const hosts = createHostStore(join(tmp, "hosts.json"));
  const history = createBindingHistory(join(tmp, "history.json"));
  const bindings = createBindingStore({ bindingsPath: join(tmp, "bindings.json"), history });
  registerProvider(ollamaProvider);
  if (opts.bound) {
    hosts.upsert({
      id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
      services: [{ providerId: "ollama", port: server.port, enabled: true, auth: null }],
    });
    bindings.set("vision", { hostId: "h1", providerId: "ollama", model: "vmodel" });
  }
  const breaker = createBreaker();
  return { resolver: createResolver({ hosts, bindings, breaker }), tmp };
}

describe("visionAgent migrated", () => {
  it("returns the resolver client's analyze result when bound", async () => {
    const { resolver, tmp } = buildResolver({ bound: true });
    setVisionResolver(resolver);
    try {
      const r = await visionAgent.analyzeImage(imgPath, "what is this?");
      expect(r).toBe("ok-content");
    } finally {
      setVisionResolver(null);
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("returns null when vision capability is unbound", async () => {
    const { resolver, tmp } = buildResolver({ bound: false });
    setVisionResolver(resolver);
    try {
      const r = await visionAgent.analyzeImage(imgPath, "?");
      expect(r).toBeNull();
    } finally {
      setVisionResolver(null);
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("returns null when no resolver is installed (default state)", async () => {
    setVisionResolver(null);
    const r = await visionAgent.analyzeImage(imgPath, "?");
    expect(r).toBeNull();
  });
});
```

- [ ] **Step 3: Replace visionAgent.ts with the migrated implementation**

Replace `server/src/services/agents/visionAgent.ts` entirely with:

```ts
/**
 * visionAgent.ts — Migrated to capability resolver (Phase C).
 *
 * Now a thin wrapper around tryGetClient("vision"). Returns null when the
 * vision capability is unbound or the bound service is offline, preserving
 * the existing graceful-degrade contract.
 */

import { createLogger } from "../../utils/logger.js";
import type { Resolver } from "../capabilities/index.js";

const log = createLogger("vision-agent");

// Resolver is installed by initCapabilities at boot. Until then, the agent
// behaves as if vision is unbound (returns null).
let resolverInstance: Resolver | null = null;

export function setVisionResolver(r: Resolver | null): void {
  resolverInstance = r;
}

export interface VisionAgent {
  analyzeImage(
    imagePath: string,
    prompt: string,
    maxTokens?: number,
    signal?: AbortSignal,
  ): Promise<string | null>;
}

export const visionAgent: VisionAgent = {
  async analyzeImage(imagePath, prompt, maxTokens = 1024, signal) {
    if (!resolverInstance) return null;
    const client = resolverInstance.tryGetClient("vision");
    if (!client) {
      log.debug("vision capability is unbound; returning null");
      return null;
    }
    try {
      return await client.analyze({ imagePath, prompt, maxTokens }, signal);
    } catch (err) {
      log.warn(`vision analyze failed: ${(err as Error).message}`);
      return null;
    }
  },
};
```

- [ ] **Step 4: Wire the resolver into the agent at boot**

Edit `server/src/bootstrap/initCapabilities.ts`. After building `resolver`, install it into the vision agent:

```ts
import { setVisionResolver } from "../services/agents/visionAgent.js";
// ... at the end of the function, after the runtime = { resolver }; line:
setVisionResolver(resolver);
```

- [ ] **Step 5: Run tests**

Run: `cd server && bun test src/__tests__/services/agents/visionAgent.migrated.test.ts`
Expected: 3 pass / 0 fail.

Then run any pre-existing visionAgent tests (if they exist) to verify they still pass. If they reference internals of the old `RemoteServiceClient`-based class, delete them (the migration deliberately removed those internals).

- [ ] **Step 6: Run cross-suite regression**

Run: `cd server && bun test 2>&1 | tail -10`
Expected: only the pre-existing baseline failures (74 unrelated to Phase C). No new failures from visionAgent migration.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/agents/visionAgent.ts server/src/__tests__/services/agents/visionAgent.migrated.test.ts server/src/bootstrap/initCapabilities.ts
git commit -m "$(cat <<'EOF'
refactor(caps): migrate visionAgent to capability resolver

visionAgent.analyzeImage now calls tryGetClient("vision") and returns
null when the capability is unbound. Drops ~220 lines of HTTP/auth/
remote-preset-fallback. On the dev box (vision bound via env-bootstrap),
behavior is identical. On a fresh install, returns null (existing
contract; caller surfaces the user-facing error).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: Migrate `researchAgentService.ts`

The research agent runs a multi-round tool-call loop with a small LLM. The migration replaces only the per-round LLM call (`/v1/chat/completions`) with `tryGetClient("research").chat(...)`. The loop logic, tool execution, and prose-result assembly stay. Drop the secondary URL fallback (the resolver now picks the right provider).

**Files:**
- Modify: `server/src/services/agents/researchAgentService.ts`
- Create: `server/src/__tests__/services/agents/researchAgentService.migrated.test.ts`

- [ ] **Step 1: Read the existing file to understand the loop structure**

Open `server/src/services/agents/researchAgentService.ts`. Identify:
- The public function (probably `runResearchAgent` or similar, around line 70-100).
- The per-round LLM call (look for `fetch(`/v1/chat/completions`)` or `RemoteServiceClient.fetch` invocations inside a loop).
- The two-tier fallback (LOCAL_OLLAMA_URL → MELMBOX_OLLAMA_URL).

You'll need to replace the per-round call site. Keep everything else — tool execution, loop counter, finish detection, citation collection.

- [ ] **Step 2: Write the migrated test**

Create `server/src/__tests__/services/agents/researchAgentService.migrated.test.ts`. The test boots a fixture HTTP server that handles `/v1/chat/completions` and tool calls; runs one round; asserts the agent calls the resolver's chat client correctly.

This is a focused test — the multi-round loop is complex and likely already has its own existing test that we'll leave alone if behavior is preserved.

Sample skeleton (adapt to the actual loop interface):

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import { ollamaProvider } from "../../../services/providers/ollama/provider.js";
import { setResearchResolver, runResearchAgent } from "../../../services/agents/researchAgentService.js";

// ... boot Bun.serve fixture, build resolver, install via setResearchResolver,
//     run one short query, assert the chat call was issued and the result
//     contains the fixture's content.
```

NOTE: depending on how complex the existing research agent's interface is, this test may be hard to write hermetically. If the agent has heavy dependencies on `executeTool` (for inner tool calls), you may need to either:

a) Mock `executeTool` for this test, OR
b) Test only the LLM-call-site shim by extracting a helper (e.g. `roundCall(messages)` that uses the resolver) and unit-testing that helper.

Recommend (b) — extract a small helper `executeResearchRound(client, messages, ...)` and unit-test it. The wider `runResearchAgent` stays mostly intact and gets covered by `test:live`.

- [ ] **Step 3: Refactor the LLM call site**

Inside `researchAgentService.ts`:

1. Add an exported `setResearchResolver(r: Resolver | null): void` (mirrors visionAgent's pattern).
2. Find the place that does `fetch(`${LOCAL_OLLAMA_URL}/v1/chat/completions`, ...)` (or the `RemoteServiceClient`-based equivalent). Replace with:

```ts
const client = resolverInstance?.tryGetClient("research");
if (!client) {
  log.info("research capability unbound; returning null");
  return null;
}
const result = await client.chat(messages, { maxTokens: ROUND_MAX_TOKENS, temperature: 0.5 }, signal);
// ... map result.content / result.finishReason into the existing round-result shape
```

3. Drop the import of `MELMBOX_HOST` from `networkRegistry.js`.
4. Drop the second `RemoteServiceClient` instance (the melmbox fallback).
5. Drop `LOCAL_OLLAMA_URL` / `MELMBOX_OLLAMA_URL` / `RESEARCH_MODEL` / `MELMBOX_RESEARCH_MODEL` constants — the resolver + binding now own URL/model selection.

Keep:
- `MAX_ROUNDS`, `TOTAL_TIMEOUT_MS`, `ROUND_TIMEOUT_MS`.
- The tool execution loop.
- The prose-result assembly.
- The `stripThinkingBlock` post-processing.

- [ ] **Step 4: Wire the resolver into the agent at boot**

Edit `initCapabilities.ts`. After `setVisionResolver(resolver);`, add:

```ts
import { setResearchResolver } from "../services/agents/researchAgentService.js";
setResearchResolver(resolver);
```

- [ ] **Step 5: Run tests**

Run: `cd server && bun test src/__tests__/services/agents/researchAgentService.migrated.test.ts`
Expected: PASS.

- [ ] **Step 6: Cross-suite regression check**

Run: `cd server && bun test 2>&1 | tail -10`
Expected: no NEW failures vs baseline. The existing test count for the research agent (if any) may shift — that's expected.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/agents/researchAgentService.ts server/src/__tests__/services/agents/researchAgentService.migrated.test.ts server/src/bootstrap/initCapabilities.ts
git commit -m "$(cat <<'EOF'
refactor(caps): migrate researchAgentService to capability resolver

Per-round LLM call now uses tryGetClient("research").chat(...). The
multi-round tool-call loop is unchanged. Drops the local→melmbox URL
fallback (resolver + binding own URL/model selection now). On the dev
box, behavior is identical via env-bootstrap. Fresh install: research
capability unbound → returns null (existing graceful-degrade contract).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: Migrate `summarizer/index.ts` and delete `melmboxQwen.ts`

The summarizer has two entry points: `summarizeMessages(messages)` (chat-context compaction) and `summarizeText(text, prompt, maxTokens?)` (arbitrary text with a custom prompt). Both should map to the resolver:
- `summarizeMessages` → `getClient("summarize")` (legacy used melmbox Qwen)
- `summarizeText` → `getClient("summarize.fast")` for short inputs (≤`LOCAL_SUMMARIZER_MAX_INPUT_CHARS`), else `getClient("summarize")`

The local Granite Tier 0 lives in `localGranite.ts`. Phase C keeps that file (it owns the lifecycle: auto-start, idle shutdown, model load). The migration only changes `index.ts` to route through the resolver. `melmboxQwen.ts` is deleted (it's redundant with the ollama provider's SummarizeClient).

**Files:**
- Modify: `server/src/services/summarizer/index.ts`
- Delete: `server/src/services/summarizer/melmboxQwen.ts`
- Create: `server/src/__tests__/services/summarizer/summarizer.migrated.test.ts`
- Delete: `server/src/__tests__/services/summarizer/melmboxQwen.test.ts` (if exists; check first)

- [ ] **Step 1: Verify which existing tests touch summarizer/melmboxQwen.ts**

Run: `find server/src/__tests__/services/summarizer -name "*.test.ts" 2>&1`
Inspect each. If a test directly imports from `melmboxQwen.ts`, it must be deleted or rewritten.

- [ ] **Step 2: Write the migrated test**

Create `server/src/__tests__/services/summarizer/summarizer.migrated.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import { ollamaProvider } from "../../../services/providers/ollama/provider.js";
import {
  setSummarizerResolver,
  summarizeMessages,
} from "../../../services/summarizer/index.js";

let server: ReturnType<typeof Bun.serve>;
let serverContent = "summary-fixture";

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/chat/completions") {
        return Response.json({
          choices: [{ message: { content: serverContent }, finish_reason: "stop" }],
        });
      }
      return new Response("", { status: 404 });
    },
  });
});
afterAll(() => server.stop());

import { beforeAll } from "bun:test";

beforeEach(() => _resetProvidersForTesting());

function buildResolver(opts: { bound: boolean }) {
  const tmp = mkdtempSync(join(tmpdir(), "sum-"));
  const hosts = createHostStore(join(tmp, "hosts.json"));
  const history = createBindingHistory(join(tmp, "history.json"));
  const bindings = createBindingStore({ bindingsPath: join(tmp, "bindings.json"), history });
  registerProvider(ollamaProvider);
  if (opts.bound) {
    hosts.upsert({
      id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
      services: [{ providerId: "ollama", port: server.port, enabled: true, auth: null }],
    });
    bindings.set("summarize", { hostId: "h1", providerId: "ollama", model: "qwen3:8b-q4_K_M" });
  }
  return { resolver: createResolver({ hosts, bindings, breaker: createBreaker() }), tmp };
}

describe("summarizer migrated", () => {
  it("summarizeMessages returns getClient('summarize').summarize output when bound", async () => {
    const { resolver, tmp } = buildResolver({ bound: true });
    setSummarizerResolver(resolver);
    try {
      const r = await summarizeMessages([{ role: "user", content: "long..." }]);
      expect(r).toBe("summary-fixture");
    } finally {
      setSummarizerResolver(null);
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("summarizeMessages returns null when summarize capability is unbound", async () => {
    const { resolver, tmp } = buildResolver({ bound: false });
    setSummarizerResolver(resolver);
    try {
      const r = await summarizeMessages([{ role: "user", content: "x" }]);
      expect(r).toBeNull();
    } finally {
      setSummarizerResolver(null);
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
```

- [ ] **Step 3: Refactor summarizer/index.ts**

Replace the `summarizeMessages` and `summarizeText` bodies with resolver-backed implementations:

```ts
import type { ChatMessage } from "../../types/index.js";
import type { Resolver } from "../capabilities/index.js";
import {
  LOCAL_SUMMARIZER_MAX_INPUT_CHARS,
  isLocalSummarizerReady,
  summarizeLocal350M,
} from "./localGranite.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("summarizer");

export {
  LOCAL_SUMMARIZER_MAX_INPUT_CHARS,
  getLocalSummarizerModel,
  initLocalSummarizer,
  isLocalSummarizerReady,
  reloadLocalSummarizer,
  shutdownLocalSummarizer,
  summarizeLocal350M,
  unloadLocalSummarizer,
} from "./localGranite.js";

export { summarizeLocal } from "./localLlama.js";

let resolverInstance: Resolver | null = null;

export function setSummarizerResolver(r: Resolver | null): void {
  resolverInstance = r;
}

export async function summarizeMessages(
  messages: ChatMessage[],
): Promise<string | null> {
  if (!resolverInstance) return null;
  const client = resolverInstance.tryGetClient("summarize");
  if (!client) {
    log.debug("summarize capability unbound; returning null");
    return null;
  }
  try {
    const out = await client.summarize(messages);
    return out || null;
  } catch (err) {
    log.warn(`summarize failed: ${(err as Error).message}`);
    return null;
  }
}

export async function summarizeText(
  text: string,
  prompt: string,
  maxTokens?: number,
): Promise<string | null> {
  // Tier 0: local Granite 350M (fast, for short inputs) — kept as before.
  if (isLocalSummarizerReady() && text.length <= LOCAL_SUMMARIZER_MAX_INPUT_CHARS) {
    const local = await summarizeLocal350M(text, prompt, maxTokens);
    if (local) return local;
  }
  // Tier 1: capability "summarize" via the resolver.
  if (!resolverInstance) return null;
  const client = resolverInstance.tryGetClient("summarize");
  if (!client) return null;
  try {
    const out = await client.summarize(
      [{ role: "user" as const, content: `${prompt}\n\n${text}` }],
      { maxTokens },
    );
    return out || null;
  } catch (err) {
    log.warn(`summarizeText failed: ${(err as Error).message}`);
    return null;
  }
}

// isAvailable is no longer driven by melmboxQwen — surface the resolver's view.
export async function isSummarizerAvailable(): Promise<boolean> {
  if (!resolverInstance) return false;
  return Boolean(resolverInstance.tryGetClient("summarize"));
}
```

- [ ] **Step 4: Delete melmboxQwen.ts**

```bash
rm server/src/services/summarizer/melmboxQwen.ts
```

If a test file `server/src/__tests__/services/summarizer/melmboxQwen.test.ts` exists, delete it too:

```bash
rm -f server/src/__tests__/services/summarizer/melmboxQwen.test.ts
```

- [ ] **Step 5: Wire the resolver into the summarizer at boot**

Edit `initCapabilities.ts`:

```ts
import { setSummarizerResolver } from "../services/summarizer/index.js";
setSummarizerResolver(resolver);
```

- [ ] **Step 6: Update any callers that referenced `isAvailable` etc.**

Search for usages of `melmboxClient` or imports from `summarizer/melmboxQwen.js`:

```bash
grep -RnE "melmboxClient|summarizer/melmboxQwen" server/src --include='*.ts' | grep -v __tests__
```

Any hits need to be updated. Likely candidates:
- `services/chat/conversationCompactor.ts` — uses `summarizeMessages` (no change needed; that function is preserved).
- The chat orchestrator may probe `melmboxClient.isAvailable` somewhere — replace with `isSummarizerAvailable()`.

- [ ] **Step 7: Run tests**

Run: `cd server && bun test src/__tests__/services/summarizer/`
Expected: new migrated test passes; any old tests that depended on melmboxClient are deleted.

- [ ] **Step 8: Commit**

```bash
git add server/src/services/summarizer/index.ts server/src/__tests__/services/summarizer/summarizer.migrated.test.ts server/src/bootstrap/initCapabilities.ts
git rm server/src/services/summarizer/melmboxQwen.ts
# Plus any test deletions or grep-found callsite edits
git commit -m "$(cat <<'EOF'
refactor(caps): migrate summarizer to capability resolver

summarizeMessages → getClient("summarize"). summarizeText → local
Granite for short inputs (unchanged), else getClient("summarize").
melmboxQwen.ts deleted — its responsibility is now in the ollama
provider's SummarizeClient. localGranite.ts retained (owns Tier 0
lifecycle). On the dev box, behavior is identical via env-bootstrap.
Fresh install: returns null per existing contract.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: `/api/agents` shape adapter

The current `/api/agents` route reads `AGENT_DEFS` and the `agent-config.json` overrides. After Phase C, those are gone. The route must keep working for one release (the existing AgentsPanel calls it) so we rewrite it as a shape adapter: read from `bindingStore` + `hostStore`, render the legacy JSON shape.

**Files:**
- Modify: `server/src/routes/models/agents/agents.ts`
- Test: existing route test (if any) needs updating

- [ ] **Step 1: Read the current route + the legacy response shape**

Look at the existing `agents.ts` route. Its `GET /agents` returns:

```json
{
  "agents": [
    {
      "id": "vision",
      "name": "Vision Agent",
      "description": "...",
      "model": "qwen2.5-vl:7b",
      "defaultModel": "gemma3:4b",
      "host": "http://192.168.30.50:11434",
      "hostLabel": "melmbox",
      "status": "online",
      "envVar": "VISION_MODEL",
      "changed": true
    },
    ...
  ]
}
```

- [ ] **Step 2: Rewrite the route**

Replace the route body to read from the new stores. Approximate shape:

```ts
import { Hono } from "hono";
import { getCapabilitiesRuntime } from "../../../bootstrap/initCapabilities.js";
import type { CapabilityId } from "../../../services/capabilities/types.js";

export const agentRoutes = new Hono();

// Map capability id → legacy "agent" shape fields.
const LEGACY_AGENT_INFO: Record<string, { id: string; name: string; description: string; envVar: string; defaultModel: string }> = {
  "vision":          { id: "vision",          name: "Vision Agent",       description: "Image analysis and OCR", envVar: "VISION_MODEL",        defaultModel: "gemma3:4b" },
  "summarize":       { id: "remote-summarizer", name: "Remote Summarizer", description: "Conversation compaction (GPU)", envVar: "SUMMARIZER_MODEL", defaultModel: "qwen3:8b-q4_K_M" },
  "summarize.fast":  { id: "local-summarizer", name: "Local Summarizer",  description: "Fast context compaction", envVar: "LOCAL_SUMMARIZER_MODEL", defaultModel: "granite4:350m" },
  "research":        { id: "research-agent",   name: "Research Agent",    description: "Autonomous web research", envVar: "RESEARCH_AGENT_MODEL", defaultModel: "qwen3:1.7b" },
  "embed":           { id: "embeddings",       name: "Embeddings",        description: "Semantic search", envVar: "EMBEDDING_MODEL", defaultModel: "argus-ai/pplx-embed-v1-0.6b:q8_0" },
};

agentRoutes.get("/agents", async (c) => {
  let runtime;
  try { runtime = getCapabilitiesRuntime(); }
  catch { return c.json({ agents: [] }); } // not initialized — empty list

  const agents = (Object.keys(LEGACY_AGENT_INFO) as CapabilityId[]).map((capId) => {
    const info = LEGACY_AGENT_INFO[capId]!;
    const desc = runtime.resolver.describeBinding(capId);
    return {
      id: info.id,
      name: info.name,
      description: info.description,
      model: desc.model ?? info.defaultModel,
      defaultModel: info.defaultModel,
      host: desc.bound ? `http://${desc.hostId}` : "",
      hostLabel: desc.hostLabel ?? "(unbound)",
      status: desc.status === "online" ? "online" : "offline",
      envVar: info.envVar,
      changed: desc.model !== undefined && desc.model !== info.defaultModel,
    };
  });

  return c.json({ agents });
});

// GET /api/agents/ollama-models — keep the existing shape; route to host's discovered models.
// PUT /api/agents/:id — for now, accept the call and update the corresponding binding's model.
//   This is a one-release compatibility layer; Phase D's Capabilities tab supersedes it.
// DELETE /api/agents/:id — clears the binding's model override (binding stays).
//
// Detailed PUT/DELETE bodies elided — adapt from the existing handler shape.
```

NOTE: the PUT/DELETE shims are best-effort. If they get too hairy, leave them returning `501` with a message: `"Use POST /api/capabilities/:id/binding (coming in Phase D)"`. That's acceptable — the existing AgentsPanel works against GET-only for the read path.

- [ ] **Step 3: Test that GET /agents returns the expected shape**

Add or update `server/src/__tests__/routes/agents.test.ts` to test the route returns the right structure with a fixture resolver.

- [ ] **Step 4: Commit**

```bash
git add server/src/routes/models/agents/agents.ts server/src/__tests__/routes/agents.test.ts
git commit -m "$(cat <<'EOF'
refactor(caps): /api/agents reads from resolver, renders legacy shape

GET /api/agents now reads bindings via describeBinding and renders the
legacy AgentsPanel JSON shape. The AgentsPanel UI keeps working until
Phase D's Capabilities tab replaces it. PUT/DELETE return 501 pointing
operators at Phase D's /api/capabilities endpoints.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: Delete `agentConfigService.ts`

After Tasks 3-6, nothing imports `agentConfigService.ts` (`/api/agents` reads from the new stores; vision/research/summarizer go through the resolver).

**Files:**
- Delete: `server/src/services/agents/agentConfigService.ts`
- Modify: any imports that still reference it

- [ ] **Step 1: Find remaining imports**

Run: `grep -RnE "from.*agentConfigService" server/src --include='*.ts'`
Expected: empty (or only the route file, which Task 6 already migrated).

If hits remain, they MUST be removed before deleting the file.

- [ ] **Step 2: Delete**

```bash
rm server/src/services/agents/agentConfigService.ts
```

- [ ] **Step 3: Run the full test suite**

Run: `cd server && bun test 2>&1 | tail -10`
Expected: same baseline pass count as before this task. No new failures.

- [ ] **Step 4: Commit**

```bash
git rm server/src/services/agents/agentConfigService.ts
git commit -m "$(cat <<'EOF'
refactor(caps): delete agentConfigService.ts

AGENT_DEFS + agent-config.json overrides are subsumed by the
capability-bindings store. /api/agents now reads bindings directly
(see preceding commit). No production code path imports this module
anymore.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: Final regression sweep

Verification only — no commits.

- [ ] **Step 1: Full Phase A+B+C surface**

Run: `cd server && bun test src/__tests__/services/capabilities/ src/__tests__/services/hosts/ src/__tests__/services/providers/ src/__tests__/services/agents/ src/__tests__/services/summarizer/ src/__tests__/bootstrap/ src/__tests__/routes/agents.test.ts 2>&1 | tail -10`
Expected: all green.

- [ ] **Step 2: Backend typecheck**

Run: `cd server && bun run typecheck 2>&1 | grep -E "(agents|summarizer|capabilities|hosts|providers)" | grep -v __tests__`
Expected: empty.

- [ ] **Step 3: Auto-enable boot path with env vars**

Run: `cd server && VISION_OLLAMA_URL=http://localhost:11434 PORT=3098 timeout 5s bun src/index.ts 2>&1 | head -15 || true`
Expected: log shows `Capabilities subsystem initialized (hosts=2, bindings>=1)` (one synthesized + host_local). No errors.

- [ ] **Step 4: Default boot with no env vars and no hosts.json**

Run: `cd server && env -u CAPABILITIES_BOOT_GATE -u VISION_OLLAMA_URL -u RESEARCH_AGENT_URL -u LOCAL_OLLAMA_URL PORT=3098 timeout 5s bun src/index.ts 2>&1 | head -15 || true`
Expected: log shows `Capabilities subsystem skipped`. Server boots normally; consumers gracefully return null when called.

Clean up any generated artifacts:

```bash
rm -f server/data/hosts.json server/data/capability-bindings.json server/data/binding-history.json
```

- [ ] **Step 5: No commit needed.** If anything fails, fix-and-recommit at the offending task.

---

## Phase C Exit Criteria

When all checks pass, Phase C is complete:

1. `services/agents/visionAgent.ts`, `services/agents/researchAgentService.ts`, `services/summarizer/index.ts` use the resolver. None imports `MELMBOX_HOST`.
2. `services/agents/agentConfigService.ts` is deleted.
3. `services/summarizer/melmboxQwen.ts` is deleted.
4. `/api/agents` returns the legacy JSON shape from new-store data.
5. With env vars set, `bun src/index.ts` auto-enables the subsystem, synthesizes a host, seeds bindings.
6. Without env vars and without `hosts.json`, `bun src/index.ts` skips the subsystem; migrated consumers return null on call.
7. Full Phase A+B+C test surface: green.

Phase D — Settings UI — can now start. The first sub-task is building the `<HostsPanel>` and replacing the existing `AgentsPanel` rail entry.
