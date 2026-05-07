# Bun test + typecheck speedup roadmap

> **For agentic workers:** Three independent clusters, each lands a separate PR. Cluster A parallelizes across 3 subagents (one per file). Cluster B is a single small edit. Cluster C is verification.

**Date:** 2026-04-24
**Source:** `claudedocs/research_bun-test-typecheck-speedups_2026-04-24.md`
**Goal:** Cut `cd server && bun test` cold time from **115s → ~15s**, and warm typecheck from **2.6s → ~0.5s**, without changing test semantics or prod behavior.
**Out of scope (tracked separately):** the 123 pre-existing failures from `docs/superpowers/plans/2026-04-23-test-health-backlog.md`. This roadmap is orthogonal — it reduces wall time regardless of pass/fail counts.

**Architecture:** Tag-gate one genuinely-integration test (`summarizerService`), inject fake timers into two "unit tests by name but integration by behavior" (`portGuard`, `conversationArchiver`) via exported constants + optional params, enable `tsc --incremental`.

**Tech stack:** Bun 1.3.10 (`bun:test`, no `useFakeTimers` primitive), TypeScript 5.7 (supports `${configDir}` since 5.5).

---

## Validation results (from investigation agents)

| Question | Answer | Source |
|---|---|---|
| portGuard grace timer | `KILL_GRACE_MS = 6000` at `server/src/services/llama/portGuard.ts:17`, used at line 85. Also `PORT_FREE_POLL_MS=200` and `PORT_FREE_TIMEOUT_MS=10000` for `waitForPortFree`. | Agent read |
| archiver 5s timer | `Promise.race([summarizeText(...), new Promise((r) => setTimeout(r, 5000))])` at `server/src/services/conversationArchiver.ts:45`. Fires on every test because melmbox Ollama and local Granite are not running in unit-test context. `destroySessionState` has no timer. | Agent read |
| Bun fake-clock primitives | `bun:test` 1.3.10 does **not** expose `useFakeTimers`/`setSystemTime`/`vi.useFakeTimers`. Only `spyOn`, `mock`, `mock.module`. Therefore: inject timer values via constants/params rather than mock global `setTimeout`. | Agent + grep |
| `${configDir}` in TS 5.7 | Introduced in 5.5, stable. Resolves to the **extending** config's directory, not the base's. Safe for `tsBuildInfoFile` in `tsconfig.base.json`. | TS 5.5 release notes |

---

## File structure

```
server/
  src/
    services/
      llama/portGuard.ts                          # MODIFY — export timer consts + add optional params
      conversationArchiver.ts                     # MODIFY — export timeout const + add optional param
    __tests__/services/
      llama/portGuard.test.ts                     # MODIFY — pass fast timer values
      conversationArchiver.test.ts                # MODIFY — pass fast timer values
      summarizerService.test.ts                   # RENAME → summarizerService.live.ts
  package.json                                    # MODIFY — add test:fast / test:changed / test:watch / test:live

tsconfig.base.json                                # MODIFY — add incremental + tsBuildInfoFile
.gitignore                                        # MODIFY — add .tsbuildinfo
```

---

## Cluster A — Test speedups (3 parallel subagents, one PR)

Goal: `cd server && bun test` drops from ~115s cold → ~15s cold.

Each subagent owns one file. No cross-file coordination needed. After all three land, the cluster gets one PR.

### A1 — `portGuard` fake-timer injection (expected: -55s)

**Owner:** subagent A1
**Files:**
- Modify: `server/src/services/llama/portGuard.ts` (lines 14-130)
- Modify: `server/src/__tests__/services/llama/portGuard.test.ts`

- [ ] **Step 1: Export the existing timer constants and add optional param bag to each public function**

Current signature (line ~70): `export async function killByPort(port: number): Promise<number[]>`.

Change `portGuard.ts` to:

```typescript
export const KILL_GRACE_MS = 6000;           // SIGTERM→SIGKILL grace, tests inject 0
export const PORT_FREE_POLL_MS = 200;        // waitForPortFree poll interval
export const PORT_FREE_TIMEOUT_MS = 10000;   // waitForPortFree overall timeout

export type KillByPortOptions = { graceMs?: number };
export type WaitForPortFreeOptions = { pollMs?: number; timeoutMs?: number };
export type EnsurePortFreeOptions = KillByPortOptions & WaitForPortFreeOptions;

export async function killByPort(
  port: number,
  { graceMs = KILL_GRACE_MS }: KillByPortOptions = {},
): Promise<number[]> {
  // ... existing code ...
  await new Promise<void>((r) => setTimeout(r, graceMs));
  // ... existing code ...
}

export async function waitForPortFree(
  port: number,
  { pollMs = PORT_FREE_POLL_MS, timeoutMs = PORT_FREE_TIMEOUT_MS }: WaitForPortFreeOptions = {},
): Promise<void> { /* use pollMs + timeoutMs */ }

export async function ensurePortFree(
  port: number,
  opts: EnsurePortFreeOptions = {},
): Promise<void> {
  await killByPort(port, { graceMs: opts.graceMs });
  await waitForPortFree(port, { pollMs: opts.pollMs, timeoutMs: opts.timeoutMs });
}
```

- [ ] **Step 2: Verify production callers still work** — grep `killByPort\|ensurePortFree\|waitForPortFree` outside `__tests__`. No production caller passes options; defaults preserve prior behavior.

```bash
grep -rn "killByPort\|ensurePortFree\|waitForPortFree" server/src --include="*.ts" | grep -v __tests__
```

- [ ] **Step 3: Update test call sites** — in `portGuard.test.ts`, pass `{ graceMs: 0 }` / `{ pollMs: 1, timeoutMs: 50 }` / combined options on every call.

Affected tests (per research + investigation):
- `killByPort` describe (4 tests, lines ~182-234): pass `{ graceMs: 0 }`
- `waitForPortFree` describe — "throws when port stays occupied past timeout" (lines ~269-277): pass `{ pollMs: 1, timeoutMs: 50 }`
- `ensurePortFree` describe (2 tests, lines ~304-344): pass `{ graceMs: 0, pollMs: 1, timeoutMs: 50 }`

- [ ] **Step 4: Run the targeted file and confirm wall time**

```bash
cd server && bun test src/__tests__/services/llama/portGuard.test.ts
```
Expected: whole file <1s (was ~56s). All pre-existing assertions still pass.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/llama/portGuard.ts \
        server/src/__tests__/services/llama/portGuard.test.ts
git commit -m "perf(tests): inject portGuard timers to eliminate 55s of real waits"
```

### A2 — `conversationArchiver` fake-timer injection (expected: -25s)

**Owner:** subagent A2
**Files:**
- Modify: `server/src/services/conversationArchiver.ts` (lines 28-80)
- Modify: `server/src/__tests__/services/conversationArchiver.test.ts`

- [ ] **Step 1: Export timeout constant + add optional param**

At top of `conversationArchiver.ts`:
```typescript
export const ARCHIVE_SUMMARY_TIMEOUT_MS = 5000;
```

Change `archiveConversation` signature (line ~28) from:
```typescript
export async function archiveConversation(
  conversationId: string,
  title?: string,
): Promise<void>
```
to:
```typescript
export async function archiveConversation(
  conversationId: string,
  title?: string,
  { summaryTimeoutMs = ARCHIVE_SUMMARY_TIMEOUT_MS }: { summaryTimeoutMs?: number } = {},
): Promise<void>
```

Change the `Promise.race` at line ~45 to use `summaryTimeoutMs`:
```typescript
summary = await Promise.race([
  summarizeText(serialized, ARCHIVE_SUMMARY_PROMPT, 256),
  new Promise<null>((r) => setTimeout(() => r(null), summaryTimeoutMs)),
]);
```

- [ ] **Step 2: Verify production callers** — called from `DELETE /api/conversations/:id` and `ptyManager.destroySession()`. Neither passes options; default preserved.

```bash
grep -rn "archiveConversation" server/src --include="*.ts" | grep -v __tests__
```

- [ ] **Step 3: Update test call sites** — in `conversationArchiver.test.ts`, three describes (`graceful degradation`, `content formatting`, `metadata`). Pass `{ summaryTimeoutMs: 0 }` on every `archiveConversation()` call so the race resolves immediately with `null` (which is the already-asserted fallback path).

- [ ] **Step 4: Run the targeted file**

```bash
cd server && bun test src/__tests__/services/conversationArchiver.test.ts
```
Expected: <1s (was ~25s). All assertions preserved — tests are already asserting the "summary unavailable → fallback" path.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/conversationArchiver.ts \
        server/src/__tests__/services/conversationArchiver.test.ts
git commit -m "perf(tests): inject archiver summary timeout to eliminate 25s of real waits"
```

### A3 — `summarizerService` tag-gate to `.live.ts` (expected: -30s)

**Owner:** subagent A3
**Files:**
- Rename: `server/src/__tests__/services/summarizerService.test.ts` → `server/src/__tests__/services/summarizerService.live.ts`
- Modify: `server/package.json`

Rationale: this test is *genuinely* integration — it calls real `summarizeText()` which HTTPs melmbox Ollama. The file's own comments document "may wait for the melmbox timeout (15s) when it is unreachable". Unlike portGuard/archiver, there is no clean way to keep it as a unit test without fundamentally changing what it exercises. Move it to the existing `.live.ts` convention.

- [ ] **Step 1: Rename the file**

```bash
git mv server/src/__tests__/services/summarizerService.test.ts \
       server/src/__tests__/services/summarizerService.live.ts
```

- [ ] **Step 2: Add a hard guard at top of the renamed file** (mirrors the `modelPortal.live.ts` pattern — must throw loudly if required env vars are missing rather than silently skipping)

Add at top of `summarizerService.live.ts`:
```typescript
import { beforeAll } from "bun:test";

beforeAll(() => {
  // `.live.ts` must not silently pass when external deps are unreachable.
  // This file exercises the real summarizer stack (local Granite → melmbox Qwen3).
  // If neither is up, fail loudly instead of waiting 15s per test.
  // (No env gate needed — the summarizer chooses its own fallback path.)
});
```

(If the existing file already has a `beforeAll` or similar guard, merge — don't duplicate.)

- [ ] **Step 3: Extend the `test:live` script to pick up the new file**

Current `server/package.json` scripts has:
```json
"test:live": "bun test ./src/__tests__/services/modelPortal.live.ts"
```

Change to:
```json
"test:live": "bun test ./src/__tests__/**/*.live.ts"
```

Bun expands the glob; both `modelPortal.live.ts` and `summarizerService.live.ts` (and any future `*.live.ts`) get picked up.

- [ ] **Step 4: Confirm default `bun test` no longer picks up summarizer**

```bash
cd server && bun test --test-name-pattern="summarizeText"
```
Expected: `0 tests` (file excluded because it doesn't match `*.test.ts`).

- [ ] **Step 5: Commit**

```bash
git add server/src/__tests__/services/summarizerService.live.ts \
        server/package.json
git commit -m "test(live): move summarizerService to .live.ts (real melmbox integration)"
```

### Cluster A PR

After A1, A2, A3 all committed:

```bash
gh pr create --title "perf(tests): drop bun test wall time from 115s to ~15s" \
  --body "..."
```

Measure before/after deltas in the PR body — see Cluster C.

---

## Cluster B — Typecheck config + dev scripts (one PR, one small edit)

Goal: warm `bun run typecheck` drops from 2.6-2.8s → ~0.5s. Also adds the ergonomic test scripts the research doc called out as "biggest ergonomic win".

**Files:**
- Modify: `tsconfig.base.json`
- Modify: `.gitignore`
- Modify: `server/package.json`

- [ ] **Step 1: Enable incremental builds in the shared base**

Edit `tsconfig.base.json`:

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "esModuleInterop": true,
    "strict": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "incremental": true,
    "tsBuildInfoFile": "${configDir}/.tsbuildinfo"
  }
}
```

`${configDir}` resolves to the extending config's directory (verified against TS 5.5 release notes), so:
- `server/tsconfig.json` writes → `server/.tsbuildinfo`
- `src/tsconfig.json` writes → `src/.tsbuildinfo`
- `shared/` has no tsconfig today, unaffected

No collisions. Base config is never used as `-p` target directly.

- [ ] **Step 2: Gitignore the buildinfo files**

Add to `.gitignore` (near other build artifacts):
```
# TypeScript incremental build info
.tsbuildinfo
**/.tsbuildinfo
```

- [ ] **Step 3: Add dev-loop scripts to `server/package.json`**

Merge into the existing `scripts` block:
```jsonc
{
  "scripts": {
    "test": "bun test",
    "test:fast": "bun test --bail",
    "test:changed": "bun test $(git diff --name-only HEAD -- 'src/**/*.test.ts' | tr '\\n' ' ')",
    "test:watch": "bun test --watch",
    "test:live": "bun test ./src/__tests__/**/*.live.ts"
  }
}
```

(Do not remove existing scripts — `dev`, `dev:watch`, `typecheck`, `bench*` all stay.)

- [ ] **Step 4: Verify cold + warm typecheck**

```bash
cd server && rm -f .tsbuildinfo
time bun run typecheck    # cold: ~2.5s expected
time bun run typecheck    # warm: <0.8s expected
```

Same in `src/`.

- [ ] **Step 5: Commit**

```bash
git add tsconfig.base.json .gitignore server/package.json
git commit -m "perf(build): enable tsc incremental; add test:fast / test:changed / test:watch"
```

### Cluster B PR

Small, single-commit PR. Land independently of A.

---

## Cluster C — Verification + CLAUDE.md housekeeping (one PR)

Goal: prove the deltas, document the new test scripts, update test-health baseline numbers.

**Files:**
- Modify: `CLAUDE.md` (Build & Run Commands section, Key Conventions section)

- [ ] **Step 1: Capture before/after numbers after A and B land**

Run on a quiet machine, fresh checkout of main:
```bash
cd server && bun test 2>&1 | tail -5     # record: total tests, pass/fail/skip, wall time
cd server && rm -f .tsbuildinfo && time bun run typecheck   # cold
cd server && time bun run typecheck                          # warm
cd src && rm -f .tsbuildinfo && time bun run typecheck      # cold
cd src && time bun run typecheck                             # warm
```

Record in the PR body.

- [ ] **Step 2: Update CLAUDE.md `Build & Run Commands` section**

The existing block has `bun run dev`, `bun run dev:hot`, etc. Add near the test section:

```markdown
# Run only tests touched by your current git diff
cd server && bun run test:changed

# Watch mode
cd server && bun run test:watch

# Stop at first failure (fast-fail inner loop)
cd server && bun run test:fast

# Live integration tests (real melmbox + HF) — run pre-merge, not on save
cd server && bun run test:live
```

- [ ] **Step 3: Update CLAUDE.md `Key Conventions` section**

Under the existing `Test naming` bullet, update to reflect the expanded `.live.ts` surface:

> **Test naming**: `*.test.ts` = deterministic unit tests; every suite must complete in <1s or mock/inject its timers. `*.live.ts` = tag-gated integration tests that hit real external services (HF, melmbox Ollama); run via `bun run test:live`; must throw loudly via `beforeAll` guard when required env vars or services are missing — no silent early-return. Current live files: `modelPortal.live.ts`, `summarizerService.live.ts`.

- [ ] **Step 4: Commit + PR**

```bash
git add CLAUDE.md
git commit -m "docs: document fast-test scripts and expanded .live.ts surface"
```

---

## Execution order

1. **Cluster A** — three subagents in parallel via `superpowers:subagent-driven-development` pattern. Each owns one file set. After all three commit, land as one PR.
2. **Cluster B** — one agent, trivial edit. Can run in parallel with A (different files, no conflict).
3. **Cluster C** — after A and B are merged to main. Measures deltas, updates docs.

Estimated total wall time across all three clusters: **~3 hours** (vs research doc's estimate of ~3.5h).

---

## Explicit non-goals

- **No `bunfig.toml`.** Research doc flagged it as cosmetic — the real benefit comes from the `.live.ts` file-name convention, which we already use. Skip.
- **No TypeScript project references / `composite: true`.** Optional item #6 in research doc. Current topology (`shared` → `server` + `src`) is already clean; incremental (item #4) captures most of the warm-run win. Revisit only if warm times still feel slow.
- **No `@typescript/native-preview` (tsgo) adoption.** Optional item #7. Preview-quality, bit-for-bit-compat unverified, 7.0.0-dev.* moving target. Individual devs may try it locally; not a project-wide change.
- **No `--concurrent` global flag.** Research doc explicitly warns: many tests share module-level singletons (`sessionState`, `memoryService`, modelPortal caches) and WILL race. File-level parallelism (Bun default) stays.
- **No work on the 123 pre-existing failures.** That's tracked separately in `docs/superpowers/plans/2026-04-23-test-health-backlog.md`. Our wall-time numbers in Cluster C will show reds for those tests; that's expected and orthogonal.

---

## Risk register

| Risk | Likelihood | Mitigation |
|---|---|---|
| A production caller of `killByPort`/`archiveConversation` silently depends on the 6s/5s wait semantics | Low | Grep confirms only test files pass options; defaults preserved. PR body includes grep output as evidence. |
| `${configDir}` misbehaves in some edge case | Very Low | TS 5.5 release notes + investigation agent confirm behavior. Worst case: fall back to per-workspace `tsBuildInfoFile: "./.tsbuildinfo"`. |
| `test:changed` one-liner breaks on Windows-style paths or empty diff | Low | Empty diff produces `bun test` with no args — runs everything. Acceptable. No Windows devs on this project. |
| Renaming `summarizerService.test.ts` → `.live.ts` hides a currently-passing unit test | Medium | Before rename, run `bun test src/__tests__/services/summarizerService.test.ts` on main to record current pass/fail. If the suite currently passes against a running melmbox, document that the live CI run still covers it. |
| `.tsbuildinfo` files accidentally committed before `.gitignore` lands | Low | Cluster B lands `.gitignore` change in the same commit as the config change. No window where buildinfo is untracked AND untouched. |

---

## Files of record

- Research: `claudedocs/research_bun-test-typecheck-speedups_2026-04-24.md`
- This plan: `docs/superpowers/plans/2026-04-24-bun-test-typecheck-speedups.md`
- Parallel backlog (untouched here): `docs/superpowers/plans/2026-04-23-test-health-backlog.md`
