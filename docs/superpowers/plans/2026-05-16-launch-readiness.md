# Launch Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take Bonobo Terminal from "WIP-dirty single-user dev tool" to "Docker-Compose-installable private beta" in five working days.

**Architecture:** Five sequential phases. Phase 1 stabilizes the working tree (types + 74 failing tests + WIP commit grouping). Phase 2 hardens the no-Ollama degraded path. Phase 3 ships a multi-stage Dockerfile + 4-service compose bundle (bonobo-app + Qdrant + Meilisearch + Crawl4AI). Phase 4 writes beta docs. Phase 5 validates on a fresh VM.

**Tech Stack:** Bun 1.3 (runtime + test runner), TypeScript, Hono, React 19, Vite 6, Docker / docker-compose v2, Alpine Linux base images, bubblewrap (sandbox), Qdrant 1.12, Meilisearch 1.11, Crawl4AI 0.5.x.

**Spec:** [`docs/superpowers/specs/2026-05-16-launch-readiness-design.md`](../specs/2026-05-16-launch-readiness-design.md)

---

## Phase 1 — Stabilize (Track 1)

Goal at end of phase: `cd server && bun run typecheck` clean, `cd src && bun run typecheck` clean, `cd server && bun test` reports 0 failures with the same `skip`/`todo` counts as today, all WIP either committed in coherent groups or reverted.

### Task 1: Fix provider type annotations

**Files:**
- Modify: `server/src/services/providers/comfyui/provider.ts`
- Modify: `server/src/services/providers/crawl4ai/provider.ts`
- Modify: `server/src/services/providers/meilisearch/provider.ts`
- Modify: `server/src/services/providers/metube/provider.ts`
- Modify: `server/src/services/providers/ollama/provider.ts`
- Modify: `server/src/services/providers/openai-compat/provider.ts`
- Modify: `server/src/services/providers/qdrant/provider.ts`

The `CapabilityProvider.client<C>` interface in `server/src/services/providers/types.ts:64` requires:

```ts
client<C extends CapabilityId>(host: ServiceHandle, capability: C, binding: BindingRecord): CapabilityClient<C>;
```

Each provider file currently has `client<C extends CapabilityId>(handle, capability: C, binding)` with no type annotations on `handle` / `binding` (TS7006). The param name `handle` can stay — only annotations need adding.

- [ ] **Step 1: Verify the baseline error count**

Run: `cd server && bun run typecheck 2>&1 | grep -c "TS7006"`
Expected: `14` (7 providers × 2 untyped params each).

- [ ] **Step 2: Add imports + annotations to ollama provider**

Edit `server/src/services/providers/ollama/provider.ts`:

```ts
import type { CapabilityProvider, CapabilityClient, ServiceHandle } from "../types.js";
import type { CapabilityId, BindingRecord } from "../../capabilities/types.js";
```

(`ServiceHandle` is exported from `../types.js`; `BindingRecord` from `../../capabilities/types.js` — verify with `grep -n "export.*BindingRecord" server/src/services/capabilities/types.ts` if uncertain.)

Replace the `client<C ...>` line with:

```ts
client<C extends CapabilityId>(handle: ServiceHandle, capability: C, binding: BindingRecord): CapabilityClient<C> {
```

- [ ] **Step 3: Apply the same pattern to the remaining 6 providers**

For each of `comfyui`, `crawl4ai`, `meilisearch`, `metube`, `openai-compat`, `qdrant`:

1. Open `server/src/services/providers/<name>/provider.ts`.
2. Ensure the import line includes `ServiceHandle` from `../types.js` and `BindingRecord` from `../../capabilities/types.js`.
3. Annotate the `client<C>` method's params: `handle: ServiceHandle`, `capability: C`, `binding: BindingRecord` (the param name may be `_binding` if the provider doesn't use it — preserve the underscore).

Note: `comfyui`, `crawl4ai`, `meilisearch`, `metube`, `qdrant` currently use `_binding` (unused). Keep the underscore prefix.

- [ ] **Step 4: Verify the 14 errors are gone**

Run: `cd server && bun run typecheck 2>&1 | grep -c "TS7006"`
Expected: `0`.

Run: `cd server && bun run typecheck 2>&1 | tail -10`
Expected: any remaining errors are NOT in `services/providers/*/provider.ts`.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/providers/*/provider.ts
git commit -m "fix(providers): re-annotate client<C> method params

ServiceHandle + BindingRecord imports were dropped during the capability
meta-extension refactor, leaving handle/binding as implicit any. No
behavior change; just restores strict typing on the 7 providers."
```

### Task 2: Fix remaining type errors

**Files:**
- Modify: `server/src/services/hosts/__tests__/hostHealthMonitor.test.ts:89`
- Modify: `server/src/services/hosts/__tests__/hostProbeService.test.ts:31, 45, 55, 66`
- Modify: `src/components/knowledge-map/knowledgeMapData.ts:261`

- [ ] **Step 1: Inspect the hostHealthMonitor error**

Run: `sed -n '85,93p' server/src/services/hosts/__tests__/hostHealthMonitor.test.ts`

Look for a `port: someHost.port` style assignment where `someHost.port` is typed as `number | undefined`. The fix is `port: someHost.port ?? 0` (or whatever sentinel the surrounding test uses).

- [ ] **Step 2: Apply the fix and verify**

Edit the offending line on `hostHealthMonitor.test.ts:89`. Re-run `cd server && bun run typecheck 2>&1 | grep hostHealthMonitor` — expect empty.

- [ ] **Step 3: Inspect hostProbeService errors (4 sites)**

Run: `sed -n '25,75p' server/src/services/hosts/__tests__/hostProbeService.test.ts`

`line 31` is a `clientFactory: <C extends CapabilityId>() => unknown` mock that doesn't match the strict `<C extends CapabilityId>(host: ServiceHandle, capability: C, binding: BindingRecord) => CapabilityClient<C>` signature. Replace with a typed stub:

```ts
clientFactory: <C extends CapabilityId>(
  _host: ServiceHandle,
  _capability: C,
  _binding: BindingRecord,
): CapabilityClient<C> => {
  return {} as CapabilityClient<C>;
},
```

(`ServiceHandle`, `BindingRecord`, `CapabilityClient` may need to be imported in the test file — match the import pattern from sibling tests.)

Lines 45, 55, 66 are the same `number | undefined` pattern as Task 2 Step 1. Apply `?? 0` (or equivalent) at each call site.

- [ ] **Step 4: Inspect knowledgeMapData error**

Run: `sed -n '255,270p' src/components/knowledge-map/knowledgeMapData.ts`
Run: `grep -n "detailIcon\|NodeOpts" node_modules/@bonobo/ui/dist/*.d.ts 2>/dev/null | head -5`

Two possible outcomes:
- If `NodeOpts` in `@bonobo/ui` has no `detailIcon` field: drop the `detailIcon: ...` property from the object literal at line 261 (the field is unused).
- If `NodeOpts` does have it but the wrong shape: align the value type.

Choose the simpler fix. Comment why in the commit message.

- [ ] **Step 5: Final typecheck verification**

Run both:
```bash
cd server && bun run typecheck
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```
Expected: both report 0 errors.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/hosts/__tests__/*.test.ts src/components/knowledge-map/knowledgeMapData.ts
git commit -m "fix(types): clear remaining strict-null + NodeOpts errors

- hostHealthMonitor/hostProbeService tests: coalesce optional port to 0
- hostProbeService: type the clientFactory stub against current interface
- knowledgeMapData: drop unused detailIcon (not in @bonobo/ui NodeOpts)"
```

### Task 3: Baseline the test failures

**Files:**
- Create: `docs/superpowers/notes/2026-05-16-test-failure-clusters.md` (scratch file, gitignored under `docs/superpowers/notes/` if not already)

- [ ] **Step 1: Capture the current failure list**

Run: `cd server && bun test 2>&1 | grep -E "^\(fail\)" > /tmp/bonobo-failures-before.txt`
Run: `wc -l /tmp/bonobo-failures-before.txt`
Expected: ~74 lines.

- [ ] **Step 2: Group failures into clusters**

Write `docs/superpowers/notes/2026-05-16-test-failure-clusters.md` with the following 6 sections, one per cluster from the spec. Under each section, paste the relevant failure lines from `/tmp/bonobo-failures-before.txt`. Mark each line `[ ]` so we can check them off as fixes land.

```markdown
# 2026-05-16 Test failure clusters

## A. Hosts / metrics (fix first — unblocks others)
- [ ] collectAllMetrics > emits an entry per registered host...
- [ ] collectAllMetrics > falls back to local-only...
- [ ] SSHManager > connection pool management > getConnection returns null...
(...rest...)

## B. Install pipeline
- [ ] selectQuantPhase > happy path...
(...)

## C. Download tooling
- [ ] download_file tool > returns success message...
(...)

## D. Tool executor
- [ ] toolExecutor > executes a registered read-tier tool...
(...)

## E. Summarizer / preset
- [ ] summarizer (migrated to resolver)...
- [ ] resolvePreset > skips overrides for remote presets

## F. Misc
- [ ] conversationArchiver > content formatting > builds archive...
- [ ] scaffold-friendly system prompt > nudges exec_script for 3+ file writes
- [ ] (unnamed)
```

- [ ] **Step 3: Commit the baseline**

```bash
mkdir -p docs/superpowers/notes
git add docs/superpowers/notes/2026-05-16-test-failure-clusters.md
git commit -m "chore(notes): baseline test failure clusters pre-stabilization"
```

### Task 4: Fix Cluster A (hosts / metrics)

Hypothesis: `getCapabilitiesRuntime()` returns a dormant runtime in test contexts because `host_local` isn't seeded by the test harness — the capabilities boot sequence (`bootstrap/initCapabilities.ts`) only runs in `app.ts`, not in unit tests.

**Files:** likely `server/src/services/metrics/collectAllMetrics.ts`, `server/src/services/ssh/SSHManager.ts`, plus their test files.

- [ ] **Step 1: Run one Cluster A test in isolation and read the error**

Run: `cd server && bun test src/__tests__/services/metrics/collectAllMetrics.test.ts 2>&1 | tail -40`

Read the error message carefully. Look for: "capabilities runtime not initialized," null host, undefined `host_local`, or similar.

- [ ] **Step 2: Locate the test setup gap**

Run: `grep -n "getCapabilitiesRuntime\|seedHostLocal\|_resetCapabilitiesForTesting" server/src/__tests__/services/metrics/collectAllMetrics.test.ts`
Run: `grep -rn "_resetCapabilitiesForTesting\|seedHostLocal" server/src/services/capabilities/ server/src/services/hosts/ | head`

Likely finding: the test was written assuming `getCapabilitiesRuntime()` would always return a populated runtime, but the new capabilities boot path requires explicit seed.

- [ ] **Step 3: Add the seed call to the test setup**

Pattern (adapt to the actual API surface):

```ts
import { _resetCapabilitiesForTesting, initCapabilitiesForTesting } from "../../../services/capabilities/runtime.js";

beforeEach(async () => {
  _resetCapabilitiesForTesting();
  await initCapabilitiesForTesting({ seedLocal: true });
});
```

If the helpers don't exist yet under those exact names, grep for similar test-only helpers (`_reset...ForTesting`) in the capabilities folder and use the established pattern.

- [ ] **Step 4: Verify Cluster A tests pass**

Run: `cd server && bun test src/__tests__/services/metrics/ src/__tests__/services/ssh/ 2>&1 | tail -20`
Expected: all 8 Cluster A tests pass.

- [ ] **Step 5: Update the cluster checklist + commit**

Check off the 8 Cluster A items in `docs/superpowers/notes/2026-05-16-test-failure-clusters.md`.

```bash
git add server/src/__tests__/services/metrics/ server/src/__tests__/services/ssh/ docs/superpowers/notes/2026-05-16-test-failure-clusters.md
git commit -m "test(hosts): seed capabilities runtime in metrics + ssh suites

After the capabilities refactor, getCapabilitiesRuntime() returns a
dormant runtime in unit tests until host_local is seeded explicitly.
Adds the missing setup; 8 failures cleared."
```

### Task 5: Fix Cluster B (install pipeline)

Hypothesis: a shared mock or fixture under `server/src/__tests__/services/modelPortal/installPipeline/` is stale after the `installModelForHardware.ts` refactor + new `installPipelineEvents` SSE wiring.

- [ ] **Step 1: Identify the shared fixture**

Run: `grep -rln "import.*fixture\|setupInstallPipeline\|mockInstallRun" server/src/__tests__/services/modelPortal/installPipeline/`

There's usually one shared helper. Open it and the failing `selectQuantPhase.test.ts:69` — compare the fixture's expected `kind` and patch shape against the current `installModelForHardware.ts` output.

- [ ] **Step 2: Run a single failing phase test with verbose output**

Run: `cd server && bun test src/__tests__/services/modelPortal/installPipeline/phases/selectQuantPhase.test.ts 2>&1 | tail -30`

Identify what the test expected vs received (we saw `Expected: "advance" / Received: "fail"`).

- [ ] **Step 3: Trace the production code path**

Open `server/src/services/modelPortal/installPipeline/phases/selectQuantPhase.ts` (or wherever the phase lives). Compare the failure mode it returns against the test's expectation. Either the test is asserting on an outdated contract, or the production code regressed.

Decision rule: if the contract was deliberately changed (commit message in `git log -- <file>` says so), update the tests. If the production code regressed, fix the code.

- [ ] **Step 4: Fix incrementally — run the whole installPipeline suite after each fix**

```bash
cd server && bun test src/__tests__/services/modelPortal/installPipeline/ 2>&1 | tail -10
```

Expected progression: 10+ failures → fewer → 0. If a single fix doesn't collapse the cluster (most should), re-cluster the remainder.

- [ ] **Step 5: Run install-tool tests too**

The cluster includes `install_model_for_hardware` (×10), `swap_active_model`, `auto_tune_preset`, `pick_optimal_quant`. These live under `server/src/__tests__/tools/models/`. Run:

```bash
cd server && bun test src/__tests__/tools/models/ 2>&1 | tail -10
```

Apply the same diagnose-fix loop.

- [ ] **Step 6: Update cluster checklist + commit**

Check off Cluster B items. Commit:

```bash
git add server/src/__tests__/services/modelPortal/installPipeline/ server/src/__tests__/tools/models/ server/src/services/modelPortal/installPipeline/ server/src/tools/models/ docs/superpowers/notes/2026-05-16-test-failure-clusters.md
git commit -m "fix(install-pipeline): reconcile phases + tools with current contracts

<one sentence per non-trivial production change; if test-only, say so>"
```

**Escape valve:** if this task exceeds 3 hours, stop. Revert the install-pipeline WIP (`git log --oneline -- server/src/services/modelPortal/installPipeline server/src/tools/models | head`, pick the safe pre-refactor SHA, revert from there). `install_model_for_hardware` is a GPU-only flow; skipping its refactor for beta is acceptable.

### Task 6: Fix Cluster C (download tooling)

Hypothesis: `setTimeout` / `AbortSignal` handling regressed in `runManagedDownload` — the 1001ms timeout figure on every failure points at the 1000ms test-injected timeout firing before completion.

**Files:** likely `server/src/services/downloadCoordinator/ManagedDownloadRunner.ts`, `server/src/tools/download/download_file.ts`, and their test files.

- [ ] **Step 1: Inspect one failing download_file test**

Run: `cd server && bun test src/__tests__/tools/download/download_file.test.ts 2>&1 | tail -50`

Look for the test's `setTimeout`/`signal` setup. Identify whether the production code is awaiting a promise that never resolves, or whether the test's `waitForCompletion` mock changed shape.

- [ ] **Step 2: Cross-check against DownloadCoordinator > size limit**

Run: `cd server && bun test --test-name-pattern "size limit" 2>&1 | tail -30`

If both fail with similar signal/timeout patterns, the bug is in the runner; if `download_file` fails but the coordinator's size-limit test passes, the bug is in the tool wrapper.

- [ ] **Step 3: Fix + verify**

Apply the smallest fix that satisfies all 6 Cluster C tests:

```bash
cd server && bun test src/__tests__/tools/download/ src/__tests__/services/downloadCoordinator/ 2>&1 | tail -10
```

- [ ] **Step 4: Commit**

```bash
git add server/src/services/downloadCoordinator/ server/src/tools/download/ server/src/__tests__/tools/download/ server/src/__tests__/services/downloadCoordinator/ docs/superpowers/notes/2026-05-16-test-failure-clusters.md
git commit -m "fix(download): reconcile signal handling in ManagedDownloadRunner"
```

### Task 7: Fix Cluster D (toolExecutor)

Hypothesis: a tool's `riskTier` or `annotations` in `server/data/tool-definitions.json` changed, and the test iterates over the registry expecting an old shape.

- [ ] **Step 1: Diff tool-definitions.json against HEAD**

Run: `git diff HEAD server/data/tool-definitions.json | head -40`

Note which tool entries gained/lost fields.

- [ ] **Step 2: Run the 4 failing tests**

Run: `cd server && bun test src/__tests__/services/tools/toolExecutor.test.ts 2>&1 | tail -40`

Identify the assertion that fails. Likely one of:
- A test fixture mock for a tool whose definition changed shape.
- An expected `displayName` / `category` / `riskTier` mismatch.

- [ ] **Step 3: Fix + verify + commit**

```bash
cd server && bun test src/__tests__/services/tools/toolExecutor.test.ts 2>&1 | tail -10
```

Expected: all 4 pass.

```bash
git add <relevant files>
git commit -m "fix(toolExecutor): align tests with updated tool-definitions shape"
```

### Task 8: Fix Cluster E (summarizer / resolvePreset)

- [ ] **Step 1: Run the 2 failing tests**

```bash
cd server && bun test src/__tests__/services/summarizer src/__tests__/services/llama/resolvePreset 2>&1 | tail -30
```

(Adjust paths if needed — grep for the test names if the paths differ.)

- [ ] **Step 2: Diagnose**

Likely root cause: `presetBridge.ts` (remote-presets bridge to `model-presets.json`) changed how it loads remote rows. Inspect:
- `git log --oneline -- server/src/services/remoteModels/presetBridge.ts`
- `git log --oneline -- server/src/services/llama/resolvePreset.ts` (or wherever resolvePreset lives)

- [ ] **Step 3: Fix + verify + commit**

```bash
git add <files>
git commit -m "fix(presets): summarizer + resolvePreset align with remote bridge"
```

### Task 9: Fix Cluster F (misc)

- [ ] **Step 1: Tackle `conversationArchiver` (×3)**

Run: `cd server && bun test src/__tests__/services/conversationArchiver 2>&1 | tail -30`

Likely a string formatting / metadata field rename. Fix and verify.

- [ ] **Step 2: Tackle `scaffold-friendly system prompt`**

Run: `cd server && bun test --test-name-pattern "scaffold-friendly" 2>&1 | tail -20`

Likely a system-prompt template string changed. Either update the assertion or the prompt.

- [ ] **Step 3: Tackle the `(unnamed)` failure**

Run: `cd server && bun test 2>&1 | grep -B 5 "^(fail) (unnamed)" | head -20`

Find the file path from the traceback. Open it and address.

- [ ] **Step 4: Final test run — must be 0 failures**

Run: `cd server && bun test 2>&1 | tail -5`

Expected: `N pass / 0 fail` (with the same `skip` / `todo` counts as the baseline in Task 3 Step 1).

If anything still fails, repeat the diagnose-fix loop. Do NOT add `.skip` to keep tests "passing."

- [ ] **Step 5: Commit + cluster checklist**

Check off all remaining items in `docs/superpowers/notes/2026-05-16-test-failure-clusters.md`.

```bash
git add <files> docs/superpowers/notes/2026-05-16-test-failure-clusters.md
git commit -m "fix(misc): clear remaining test failures (archiver, scaffold prompt)"
```

### Task 10: Group remaining WIP into coherent feature commits

By now, types and tests are clean. The remaining unstaged work is feature changes that landed during the refactor sprint. Group them into ~4 commits.

- [ ] **Step 1: Inspect what's left**

Run: `git status --short`

Expected: a mix of capabilities, onboarding, ChatInstallChip, DiagnosticsPanel, and projectFilesWatcher changes.

- [ ] **Step 2: Stage + commit the capabilities meta extension**

```bash
git add server/src/services/capabilities/types.ts \
        server/src/services/providers/*/provider.ts \
        server/src/routes/system/capabilities.ts \
        server/src/services/capabilities/registry.ts \
        src/types/capabilities.ts \
        src/components/onboarding/capabilityIcons.ts \
        src/components/settings/capabilities/CapabilityRow.tsx \
        src/components/settings/capabilities/CapabilitiesPanel.module.css \
        server/src/__tests__/routes/capabilities.test.ts \
        src/components/settings/hosts/HostCard.tsx
git commit -m "feat(capabilities): description + iconKey on CapabilityDef + provider meta

Surfaces in onboarding BindStep + settings CapabilityRow via the new
useCapabilityRegistry hook + capabilityIcons.ts CAP_ICON_BY_KEY map.
Backend stays UI-dep free."
```

- [ ] **Step 3: Commit the onboarding polish**

```bash
git add src/components/onboarding/ \
        src/components/settings/shared/ConfigSection.tsx \
        src/components/settings/SettingsDrawer.tsx
git commit -m "feat(onboarding): WelcomeStep bg + ConfigSection role=button + close icon

WelcomeStep gets welcome-bg.webp + 'Bonobo Terminal' heading.
OnboardingFlow close button switches to X icon; label removed.
ConfigSection swaps nested button for div[role=button] (17 sections,
fixes nested-button a11y violation)."
```

- [ ] **Step 4: Commit the ChatInstallChip + install-progress wiring**

```bash
git add src/components/chat/blocks/ChatInstallChip.tsx \
        src/components/chat/blocks/ChatInstallChip.module.css \
        src/components/chat/blocks/ToolCallInline.tsx \
        src/components/chat/messages/ChatMessage.tsx \
        src/stores/chatInstallRunsStore.ts \
        src/utils/streamCallbacks.ts \
        src/views/models/ModelsPage.tsx \
        server/src/routes/system/system.ts \
        server/src/services/chat/context/budget.ts \
        server/src/services/logRing.ts \
        server/src/services/projectFilesWatcher.ts \
        server/src/__tests__/services/chat/contextManager.test.ts \
        server/src/__tests__/services/projectFilesWatcher.test.ts \
        server/src/__tests__/services/modelPortal.pathShape.test.ts \
        server/src/__tests__/tools/models/installModelForHardware.test.ts \
        server/src/tools/models/installModelForHardware.ts
git commit -m "feat(chat): install-progress chip + projectFilesWatcher refinements

Surfaces /api/install-runs SSE in chat as a ChatInstallChip block.
projectFilesWatcher gains tighter skip-dir handling; logRing
helpers; budget tweaks."
```

- [ ] **Step 5: Commit the DiagnosticsPanel migration**

```bash
git add src/components/settings/diagnostics/
git commit -m "refactor(settings): drop LogViewer (replaced by DiagnosticsPanel)

Removed 1064 LOC of obsolete LogViewer in favor of the tree-style
DiagnosticsPanel landed in 2026-05-15."
```

- [ ] **Step 6: Commit residuals (data + lock + CLAUDE.md)**

```bash
git status --short
# Inspect anything remaining.
git add CLAUDE.md bun.lock server/data/*.json src/services/modelPortal/http.ts \
        src/stores/uiStore.ts
git commit -m "chore: data + lockfile + apiFetch 15s timeout + CLAUDE.md tweaks"
```

- [ ] **Step 7: Phase 1 gate**

Run both:
```bash
cd server && bun run typecheck && bun test 2>&1 | tail -3
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

Expected: no type errors anywhere, 0 test failures.

Run: `git status --short`
Expected: clean working tree (or only `docs/superpowers/notes/` if you kept the scratch file).

---

## Phase 2 — Capabilities degraded path (Track 2)

Goal at end of phase: a fresh boot with no Ollama anywhere reaches the onboarding `DoneStep`, sends a chat to a remote provider, and can `save_memory` + `search_memory` with degraded results. No `tryGetClient` crash, no SSE breakage.

### Task 11: Add the "no embeddings binding" boot test

**Files:**
- Create: `server/src/__tests__/services/capabilities/degradedBoot.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, test, expect, beforeEach } from "bun:test";
import { _resetCapabilitiesForTesting, initCapabilitiesForTesting } from "../../../services/capabilities/runtime.js";
import { tryGetClient } from "../../../services/capabilities/resolver.js"; // adapt to actual export

describe("degraded boot (no embeddings binding)", () => {
  beforeEach(async () => {
    _resetCapabilitiesForTesting();
    await initCapabilitiesForTesting({ seedLocal: true, bindings: {} });
  });

  test("tryGetClient('embed') returns null without throwing", async () => {
    const client = await tryGetClient("embed");
    expect(client).toBeNull();
  });

  test("tryGetClient('chat') returns null without throwing when no chat host bound", async () => {
    const client = await tryGetClient("chat");
    expect(client).toBeNull();
  });
});
```

(Adapt the import paths to match the real `resolver.ts` / `runtime.ts` exports — grep first if uncertain.)

- [ ] **Step 2: Run the test, expect green**

If the test passes immediately, the contract is already correct — proceed to Task 12. If it throws, that's a regression — fix the resolver to return `null` on missing binding, not throw.

- [ ] **Step 3: Commit**

```bash
git add server/src/__tests__/services/capabilities/degradedBoot.test.ts
git commit -m "test(capabilities): pin tryGetClient null-return on missing binding"
```

### Task 12: Add the "memory save without embeddings" path

**Files:**
- Modify: `server/src/services/knowledge/memory/memoryStore.ts` (or wherever `save_memory` writes)
- Test: `server/src/__tests__/services/knowledge/memoryStoreDegraded.test.ts` (create)

- [ ] **Step 1: Inspect the current save path**

Run: `grep -n "embed\|tryGetClient" server/src/services/knowledge/memory/memoryStore.ts | head`

Identify whether the current code throws or silently fails when `tryGetClient("embed")` returns `null`.

- [ ] **Step 2: Write the failing test**

```ts
import { describe, test, expect } from "bun:test";
import { saveMemory } from "../../../services/knowledge/memory/memoryStore.js";
// + capability setup helpers

test("saveMemory persists keyword-only entry when embeddings unbound", async () => {
  // setup with no embed binding
  const id = await saveMemory({ text: "the cat is on the mat", source: "test" });
  expect(id).toBeTruthy();
  // verify it's queryable via Meili keyword search
  const hits = await searchMemory({ query: "cat", mode: "keyword" });
  expect(hits.some(h => h.id === id)).toBe(true);
});
```

Run: `cd server && bun test src/__tests__/services/knowledge/memoryStoreDegraded.test.ts 2>&1 | tail -10`
Expected: FAIL (either throws on embed-null, or saveMemory rejects).

- [ ] **Step 3: Implement the fallback**

In `memoryStore.ts`:

```ts
const embedClient = await tryGetClient("embed");
const embedding = embedClient ? await embedClient.embed(text) : null;
// persist row with embedding nullable
// if embedding is null, write a [NO-EMBED] tag into the metadata so
// search_memory can flag it in the UI
```

Ensure Meili indexing happens regardless of `embedding != null`.

- [ ] **Step 4: Verify + commit**

Run: `cd server && bun test src/__tests__/services/knowledge/ 2>&1 | tail -10`
Expected: all green.

```bash
git add server/src/services/knowledge/memory/memoryStore.ts server/src/__tests__/services/knowledge/memoryStoreDegraded.test.ts
git commit -m "feat(memory): keyword-only fallback when embeddings unbound

saveMemory tags entries [NO-EMBED] when tryGetClient('embed') returns
null, but still indexes them in Meili so keyword search_memory works.
Required for the no-Ollama beta path."
```

### Task 13: Surface the degraded state in Diagnostics

**Files:**
- Modify: `src/components/settings/diagnostics/DiagnosticsPanel.tsx`
- Modify: `server/src/routes/system/system.ts` (extend `/api/system/health` or `/api/system/capabilities-summary` response)

- [ ] **Step 1: Add a capabilities-summary endpoint OR extend the health response**

Decide based on what `DiagnosticsPanel.tsx` already consumes. The simpler path: extend `/api/system` health to include `capabilitiesSummary: { embeddings: 'bound'|'unbound', chat: 'bound'|'unbound', ... }`.

- [ ] **Step 2: Render a yellow banner in Diagnostics when any required capability is unbound**

Add a `<Banner>` (or whatever the host uses) at the top of `DiagnosticsPanel.tsx`:

```tsx
{capSummary.embeddings === "unbound" && (
  <Banner intent="warning">
    Embeddings disabled — install Ollama on the host to enable semantic memory.
    See <a href="/docs/beta/getting-started.md#ollama-setup">setup guide</a>.
  </Banner>
)}
```

- [ ] **Step 3: Smoke-test in the browser**

Run: `bun run dev:hot` (from repo root, in a separate terminal).
Open `http://localhost:5173`, navigate Settings → Diagnostics. With no Ollama configured (set in `data/capability-bindings.json` empty), the banner appears. Bind embeddings → the banner disappears.

- [ ] **Step 4: Commit**

```bash
git add src/components/settings/diagnostics/ server/src/routes/system/system.ts
git commit -m "feat(diagnostics): banner when required capabilities are unbound"
```

### Task 14: Verify the onboarding skip path

The onboarding `ModelsStep` already has "skip this" wiring (per the spec). Verify it doesn't wedge the next step's state.

- [ ] **Step 1: Manual smoke test**

Reset onboarding state (or use a fresh conversations.db). Start `bun run dev:hot`. Walk: Welcome → Auth (paste token) → Discover (no hosts) → Bind (skip) → Models (skip) → Done. Verify "Done" CTA navigates to chat, the conversation list loads, and you can send a message to a configured remote provider.

- [ ] **Step 2: If wedged, identify the wedge**

Most common: `BindStep` or `ModelsStep` `onContinue` callback bails on empty state. Patch the relevant step to allow skip-through.

- [ ] **Step 3: Commit if a fix was needed**

```bash
git add <files>
git commit -m "fix(onboarding): allow Models step skip-through to DoneStep"
```

(If no fix needed, skip this step.)

- [ ] **Step 4: Phase 2 gate**

Run: `cd server && bun test 2>&1 | tail -3`
Expected: 0 failures.

Manual: fresh boot with no hosts.json and no `.env` chat keys → onboarding wizard reaches DoneStep; after pasting a Synthetic key in Settings, a chat message succeeds.

---

## Phase 3 — Bundle & packaging (Track 3)

Goal at end of phase: `docker compose up -d` on the dev box boots all four containers to `healthy`; `curl localhost:3000/api/system` returns 200; auth token visible in `docker compose logs bonobo-app`; onboarding wizard loads at `localhost:5173`.

### Task 15: Add `.dockerignore`

**Files:**
- Create: `.dockerignore`

- [ ] **Step 1: Write the ignore file**

```
.git
.gitignore
node_modules
**/node_modules
**/.next
**/dist
src/dist
server/data/conversations.db*
server/data/.auth-token
server/data/downloads/
server/data/installs/
server/data/screenshots/
server/data/hosts.json
server/data/capability-bindings.json
server/data/network-hosts.json.legacy.json
server/data/downloads.json
server/data/downloads.json.pre-cleanup-bak
docs/
.env
.env.local
*.log
.DS_Store
.idea
.vscode
playwright-report/
test-results/
e2e-tests/
docs/superpowers/notes/
```

- [ ] **Step 2: Commit**

```bash
git add .dockerignore
git commit -m "build(docker): add .dockerignore"
```

### Task 16: Write the multi-stage Dockerfile

**Files:**
- Create: `Dockerfile`

- [ ] **Step 1: Write the Dockerfile**

```dockerfile
# syntax=docker/dockerfile:1.7
ARG BUN_VERSION=1.3-alpine

# ---------- Stage 1: deps ----------
FROM oven/bun:${BUN_VERSION} AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY server/package.json server/
COPY src/package.json src/
COPY shared/package.json shared/
RUN bun install --frozen-lockfile

# ---------- Stage 2: build frontend ----------
FROM deps AS build
COPY shared/ shared/
COPY src/ src/
WORKDIR /app/src
RUN bun run build

# ---------- Stage 3: runtime ----------
FROM oven/bun:${BUN_VERSION} AS runtime
RUN apk add --no-cache bubblewrap ca-certificates git su-exec curl
RUN addgroup -g 10001 bonobo && adduser -D -u 10001 -G bonobo bonobo
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/server/node_modules ./server/node_modules
COPY --from=build /app/src/dist ./src/dist
COPY server/ ./server/
COPY shared/ ./shared/
COPY package.json bun.lock ./
COPY server/scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
RUN mkdir -p /app/server/data && chown -R bonobo:bonobo /app/server/data
ENV NODE_ENV=production \
    BONOBO_DOCKER=1 \
    SANDBOX_BACKEND=bwrap \
    PORT=3000 \
    VITE_PREVIEW_PORT=5173
EXPOSE 3000 5173
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["bun", "run", "--filter", "server", "start"]
```

Verify `server/package.json` has a `start` script. If not, replace `start` with the actual server entry command (e.g., `bun run src/index.ts`).

- [ ] **Step 2: Verify `server start` script exists**

Run: `grep '"start"' server/package.json`

If absent, add it:

```bash
# In server/package.json scripts:
"start": "bun run src/index.ts"
```

(Or whatever the dev script does without `--watch`.)

Commit the `package.json` change separately if needed.

- [ ] **Step 3: Build the image**

Run: `docker build -t bonobo-app:dev .`
Expected: success, image ~400-600 MB.

If the build fails, fix and re-run before moving on. Common issues:
- Workspace package symlinks not resolving → ensure `bun install` runs at the root.
- Missing apt packages → add to the runtime stage.

- [ ] **Step 4: Commit**

```bash
git add Dockerfile
git commit -m "build(docker): multi-stage Bun+Alpine image"
```

### Task 17: Write the docker entrypoint

**Files:**
- Create: `server/scripts/docker-entrypoint.sh`

- [ ] **Step 1: Write the script**

```bash
#!/bin/sh
set -eu

DATA_DIR=/app/server/data
HOSTS_FILE="$DATA_DIR/hosts.json"
BINDINGS_FILE="$DATA_DIR/capability-bindings.json"
AUTH_TOKEN_FILE="$DATA_DIR/.auth-token"
SANDBOX_STATUS_FILE="$DATA_DIR/sandbox-status.json"

mkdir -p "$DATA_DIR"

# 1. Auth token
if [ ! -f "$AUTH_TOKEN_FILE" ]; then
    head -c 32 /dev/urandom | base64 | tr -d '+/=\n' | head -c 32 > "$AUTH_TOKEN_FILE"
    echo "=== BONOBO AUTH TOKEN ==="
    echo "$(cat "$AUTH_TOKEN_FILE")"
    echo "=== Save this; it will be needed in the UI on first connect ==="
fi

# 2. Seed hosts.json
if [ ! -f "$HOSTS_FILE" ]; then
    cat > "$HOSTS_FILE" <<EOF
{
  "version": 1,
  "hosts": [
    { "id": "host_local", "label": "App container", "hostname": "localhost", "services": [] },
    { "id": "qdrant", "label": "Qdrant (bundled)", "hostname": "qdrant", "services": [{ "providerId": "qdrant", "port": 6333, "enabled": true }] },
    { "id": "meilisearch", "label": "Meilisearch (bundled)", "hostname": "meilisearch", "services": [{ "providerId": "meilisearch", "port": 7700, "enabled": true, "auth": { "apiKey": "${MEILI_MASTER_KEY:-bonobo-dev-key-change-me}" } }] },
    { "id": "crawl4ai", "label": "Crawl4AI (bundled)", "hostname": "crawl4ai", "services": [{ "providerId": "crawl4ai", "port": 11235, "enabled": true }] }
  ]
}
EOF
    if [ "${OLLAMA_HOST_BRIDGE:-0}" = "1" ]; then
        # Append a host pointing at host.docker.internal:11434
        # (use a tiny JSON merge — simplest is a Bun one-liner)
        bun -e '
            const fs = require("fs");
            const j = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
            j.hosts.push({ id: "ollama_host", label: "Host Ollama (bridged)", hostname: "host.docker.internal", services: [{ providerId: "ollama", port: 11434, enabled: true }] });
            fs.writeFileSync(process.argv[1], JSON.stringify(j, null, 2));
        ' "$HOSTS_FILE"
    fi
fi

# 3. Seed capability bindings
if [ ! -f "$BINDINGS_FILE" ]; then
    cat > "$BINDINGS_FILE" <<EOF
{
  "version": 1,
  "bindings": {
    "vector-store": { "hostId": "qdrant", "providerId": "qdrant" },
    "text-search": { "hostId": "meilisearch", "providerId": "meilisearch" },
    "web-scrape": { "hostId": "crawl4ai", "providerId": "crawl4ai" }
  }
}
EOF
fi

# 4. Sandbox probe
if bwrap --unshare-all true 2>/dev/null; then
    echo '{"backend":"bwrap","status":"ok","ts":"'$(date -u +%FT%TZ)'"}' > "$SANDBOX_STATUS_FILE"
else
    echo '{"backend":"none","status":"unconfined","reason":"bwrap probe failed","ts":"'$(date -u +%FT%TZ)'"}' > "$SANDBOX_STATUS_FILE"
    echo "WARNING: bwrap sandbox unavailable — exec tools will run unconfined." >&2
fi

# 5. Fix ownership and drop to bonobo
chown -R bonobo:bonobo "$DATA_DIR"

exec su-exec bonobo "$@"
```

- [ ] **Step 2: Make sure the host can read it before COPY**

Run: `chmod +x server/scripts/docker-entrypoint.sh`

- [ ] **Step 3: Rebuild and run a one-shot smoke**

```bash
docker build -t bonobo-app:dev .
docker run --rm bonobo-app:dev sh -c "ls -la /app/server/data && cat /app/server/data/.auth-token | head -c 16 && echo"
```

Expected: `.auth-token` exists, `hosts.json` exists, `capability-bindings.json` exists, sandbox-status reports either `ok` or `unconfined`.

- [ ] **Step 4: Commit**

```bash
git add server/scripts/docker-entrypoint.sh
git commit -m "build(docker): entrypoint seeds data dir + sandbox probe"
```

### Task 18: Write `docker-compose.yml`

**Files:**
- Create: `docker-compose.yml`

- [ ] **Step 1: Write the compose file**

```yaml
services:
  bonobo-app:
    build: .
    image: bonobo-app:dev
    container_name: bonobo-app
    ports:
      - "5173:5173"
      - "3000:3000"
    volumes:
      - bonobo-data:/app/server/data
      - bonobo-conversations:/app/server/data/conversations
      - ${HOME}/.cache/huggingface:/home/bonobo/.cache/huggingface
    env_file: .env
    extra_hosts:
      - "host.docker.internal:host-gateway"
    depends_on:
      qdrant:
        condition: service_healthy
      meilisearch:
        condition: service_healthy
      crawl4ai:
        condition: service_healthy
    networks: [bonobo]
    restart: unless-stopped

  qdrant:
    image: qdrant/qdrant:v1.12.4
    container_name: bonobo-qdrant
    volumes:
      - qdrant-data:/qdrant/storage
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://localhost:6333/healthz || exit 1"]
      interval: 5s
      timeout: 3s
      retries: 12
    networks: [bonobo]
    restart: unless-stopped

  meilisearch:
    image: getmeili/meilisearch:v1.11
    container_name: bonobo-meilisearch
    environment:
      MEILI_NO_ANALYTICS: "true"
      MEILI_ENV: production
      MEILI_MASTER_KEY: ${MEILI_MASTER_KEY:-bonobo-dev-key-change-me}
    volumes:
      - meili-data:/meili_data
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://localhost:7700/health"]
      interval: 5s
      timeout: 3s
      retries: 12
    networks: [bonobo]
    restart: unless-stopped

  crawl4ai:
    image: unclecode/crawl4ai:0.5.0
    container_name: bonobo-crawl4ai
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://localhost:11235/health"]
      interval: 10s
      timeout: 5s
      retries: 6
    networks: [bonobo]
    restart: unless-stopped

volumes:
  bonobo-data:
  bonobo-conversations:
  qdrant-data:
  meili-data:

networks:
  bonobo:
    driver: bridge
```

- [ ] **Step 2: Pin the Crawl4AI tag**

Run: `docker pull unclecode/crawl4ai:0.5.0` — if it fails, switch the tag to the latest known-good (`docker image inspect unclecode/crawl4ai:latest` then pin to that digest).

- [ ] **Step 3: Bring it up**

```bash
docker compose up -d
docker compose ps
```

Expected: all 4 services `healthy` within ~60s. If `bonobo-app` keeps restarting, run `docker compose logs bonobo-app | tail -50` and address.

- [ ] **Step 4: Verify the API**

```bash
TOKEN=$(docker compose logs bonobo-app 2>&1 | grep -A1 "AUTH TOKEN" | tail -1 | tr -d '[:space:]')
curl -fsS -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/system | head -50
```

Expected: 200 OK, JSON health response.

- [ ] **Step 5: Verify the UI**

Open `http://localhost:5173`. Onboarding wizard should appear. Paste the token. Walk through to "Done."

- [ ] **Step 6: Bring it down + commit**

```bash
docker compose down
git add docker-compose.yml
git commit -m "build(docker): compose with qdrant + meili + crawl4ai"
```

### Task 19: Rewrite `.env.example`

**Files:**
- Modify: `.env.example`

- [ ] **Step 1: Audit current `.env.example`**

Run: `cat .env.example | wc -l`
Run: `grep -E "MELMBOX|RAIDBOX|192\.168" .env.example`

Strip every LAN-specific default.

- [ ] **Step 2: Rewrite**

```bash
# ===== Required for first chat =====
# Choose at least one provider key + a Hugging Face token.
SYNTHETIC_API_KEY=
ANTHROPIC_API_KEY=
DEEPINFRA_API_KEY=
MINIMAX_API_KEY=
HF_TOKEN=

# ===== Bundled services =====
# Generated automatically by the container, but you should change it.
# Generate with: openssl rand -hex 32
MEILI_MASTER_KEY=

# ===== Optional integrations =====
# Set to 1 to make the app discover an Ollama instance running on the HOST
# (outside Docker, at host.docker.internal:11434).
OLLAMA_HOST_BRIDGE=0

# Override the Ollama URL the local-summarizer uses. Default = unset (disabled).
LOCAL_OLLAMA_URL=

# Anthropic prompt caching is on by default; set to 1 to disable.
ANTHROPIC_DISABLE_CACHING=0

# ===== Limits (advanced) =====
# Maximum tool-call rounds per chat turn. Default = 16. Clamped to 30.
BONOBO_MAX_ROUNDS_CEILING=30
```

- [ ] **Step 3: Verify the app still boots with this minimal env**

```bash
cp .env.example .env
# Edit .env: paste a real SYNTHETIC_API_KEY + HF_TOKEN + a random MEILI_MASTER_KEY
docker compose up -d
sleep 20
docker compose logs bonobo-app | tail -20
curl -fsS http://localhost:3000/api/system >/dev/null && echo OK
docker compose down
```

Expected: `OK`.

- [ ] **Step 4: Commit**

```bash
git add .env.example
git commit -m "build(docker): rewrite .env.example for container context"
```

### Task 20: Phase 3 gate — end-to-end smoke on dev host

- [ ] **Step 1: Cold boot from scratch**

```bash
docker compose down -v   # remove volumes too
rm -f .env
cp .env.example .env
# Edit .env: minimum keys
docker compose up -d
```

- [ ] **Step 2: Verify all four containers report healthy**

Run: `docker compose ps`
Expected: 4 services, all `Up` and `(healthy)`.

- [ ] **Step 3: Walk the onboarding wizard end-to-end**

Browser: `http://localhost:5173`. Paste token from `docker compose logs`. Step through Welcome → Auth → Discover (bundled services should appear) → Bind → Models (skip) → Done.

- [ ] **Step 4: Send a chat message**

In the chat UI, configure a provider in Settings (paste your Synthetic key URL/model), send "hello" — expect a streamed reply.

- [ ] **Step 5: Try `save_memory` / `search_memory`**

Send a message that triggers `save_memory` ("remember that the launch date is Friday"). Then `search_memory` ("when is launch"). Expect a hit, possibly tagged `[NO-EMBED]`.

- [ ] **Step 6: Tear down + commit any fixups**

```bash
docker compose down
```

If any fixups were committed during this task, the cluster is clean. Otherwise nothing to commit here.

---

## Phase 4 — Docs (Track 4)

### Task 21: Rewrite README.md top

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Read current README**

Run: `head -40 README.md`

Identify where the existing dev instructions start. We'll insert a new "Run the private beta" section above them, then label the rest "Developing on Bonobo."

- [ ] **Step 2: Insert the beta quickstart**

At the top (after the title block), add:

```markdown
## Run the private beta

Requirements: Linux/macOS host with Docker 24+ and ~5 GB free disk.

```sh
git clone <repo-url> && cd bonobo-terminal
cp .env.example .env                # then edit: HF_TOKEN, one provider key, MEILI_MASTER_KEY
docker compose up -d
docker compose logs bonobo-app | grep -A1 "AUTH TOKEN"   # one-time grab
open http://localhost:5173
```

The onboarding wizard handles the rest. For chat you need at least one of:
a remote API key in `.env`, or Ollama running on your host
(`curl https://ollama.com/install.sh | sh` + `ollama pull qwen2.5:7b`).

See [docs/beta/getting-started.md](docs/beta/getting-started.md) for the full guide and
[docs/beta/known-issues.md](docs/beta/known-issues.md) for current limitations.

## Developing on Bonobo
```

(Then the existing dev content follows under "Developing on Bonobo.")

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs(readme): beta quickstart"
```

### Task 22: Write `docs/beta/getting-started.md`

**Files:**
- Create: `docs/beta/getting-started.md`

- [ ] **Step 1: Write the doc (template below — fill in actual repo URLs)**

```markdown
# Bonobo Terminal — Beta Getting Started

## What you're installing

The bundle ships four containers:

- **bonobo-app** — the API + UI (Bun + Hono backend, React 19 frontend at port 5173).
- **qdrant** — vector store for semantic memory (port 6333, internal only).
- **meilisearch** — keyword search for conversations + memory (port 7700, internal only).
- **crawl4ai** — web scraping backend used by the `web_scrape` tool.

What's **not** in the bundle:

- A local LLM. You bring chat capability via a remote provider key (Synthetic / Anthropic / DeepInfra / MiniMax) or by running Ollama on your host.
- ComfyUI / video generation.
- A GPU runtime.

## Step 1 — Install Docker

(Skip if you already have it.)

Ubuntu/Debian:
```sh
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER && newgrp docker
```

macOS: Docker Desktop from docker.com.

## Step 2 — Clone + configure

```sh
git clone <repo-url> && cd bonobo-terminal
cp .env.example .env
```

Edit `.env`. Minimum:
- One of `SYNTHETIC_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPINFRA_API_KEY`, `MINIMAX_API_KEY`.
- `HF_TOKEN` — get one at https://huggingface.co/settings/tokens (read access is enough).
- `MEILI_MASTER_KEY` — generate with `openssl rand -hex 32`.

## Step 3 — Boot the stack

```sh
docker compose up -d
docker compose ps        # all 4 should be healthy in ~60s
```

Grab your auth token:
```sh
docker compose logs bonobo-app | grep -A1 "AUTH TOKEN"
```

## Step 4 — Onboarding

Open http://localhost:5173. Paste your token when prompted. Walk through:

- **Welcome** — name your install.
- **Auth** — paste the token again (yes, twice; the first is at the API boundary).
- **Discover** — the bundled qdrant/meili/crawl4ai are pre-bound. Optionally probe `host.docker.internal:11434` if you set `OLLAMA_HOST_BRIDGE=1`.
- **Bind** — pre-filled. Click through.
- **Models** — pick a remote provider preset. If you didn't paste a key in `.env`, paste it here.
- **Done** — go to chat.

## Step 5 — (Optional) Run Ollama on the host

If you want semantic memory + local summarization, install Ollama on the host (not in Docker):

```sh
curl https://ollama.com/install.sh | sh
ollama pull granite-embedding:30m   # for embeddings
ollama pull qwen2.5:1.5b            # for the local context summarizer
ollama serve   # if not already running
```

Then set `OLLAMA_HOST_BRIDGE=1` in `.env` and `docker compose restart bonobo-app`. The app will discover `host.docker.internal:11434` and you can bind embeddings + summarization in Settings → Capabilities.

## Data & backups

Everything lives in Docker named volumes:

```sh
docker volume ls | grep bonobo
# bonobo_bonobo-data            — conversations.db, configs, downloads
# bonobo_bonobo-conversations   — conversation history
# bonobo_qdrant-data            — embeddings
# bonobo_meili-data             — search indexes
```

Back up with `docker run --rm -v bonobo_bonobo-data:/src -v $PWD:/dst alpine tar czf /dst/bonobo-data.tgz -C /src .` (repeat per volume).

## Updates

```sh
git pull
docker compose pull              # pulls qdrant / meili / crawl4ai updates
docker compose build bonobo-app  # rebuilds the app image
docker compose up -d
```

## Getting help

Bug reports: <issue-tracker-url>. Include the output of `docker compose logs bonobo-app | tail -100`.

See also: [known-issues.md](known-issues.md).
```

- [ ] **Step 2: Commit**

```bash
mkdir -p docs/beta
git add docs/beta/getting-started.md
git commit -m "docs(beta): getting-started guide"
```

### Task 23: Write `docs/beta/known-issues.md`

**Files:**
- Create: `docs/beta/known-issues.md`

- [ ] **Step 1: Write the doc**

```markdown
# Known Issues — 0.1.0-beta

## Bundle scope

- **No GPU acceleration in the bundle.** The `bonobo-app` image is CPU-only. For local LLMs at usable speed, install `ik_llama.cpp` or another local model server on the host and point bonobo at it via Settings → Models → Local llama-server URL.
- **No video generation.** ComfyUI / LTX-2.3 are not bundled. The `generate_video` tool will be discoverable but will fail until you point it at a ComfyUI host.
- **No MeTube / yt-dlp containerized.** `download_media` for YouTube needs yt-dlp on the host or a MeTube instance you operate.

## Sandbox

- **SmolVM / libkrun unavailable in Docker.** `exec_command` / `exec_script` / `run_code` run inside bwrap if the kernel allows unprivileged user namespaces; otherwise they run unconfined inside the container. Settings → Diagnostics shows which mode is active. The container is its own isolation boundary, but tool execution does not get additional confinement in unconfined mode.

## Networking

- **HTTP only.** The bundle does not terminate TLS. For external exposure, put a reverse proxy (Caddy, nginx) in front of `5173` + `3000`.
- **Single-user.** Auth is a single bearer token. Multi-user / team flows are not in 0.1.0-beta.

## Search & memory

- **Without Ollama on the host, memory uses keyword search only.** `save_memory` still works; entries get a `[NO-EMBED]` tag. Once you wire up Ollama embeddings, existing entries stay keyword-only (re-embedding is a manual `bun run scripts/reembed-qdrant.ts` operation, currently undocumented for beta — ask if you need this).
- **Web search assumes Crawl4AI is up.** SearXNG-MCP is not bundled.

## Data preservation

- **No migrations promised.** Volume schema may change between 0.1.0-beta and 0.2.0; if so, the upgrade path is "back up, wipe, restore conversation exports manually." Stable schema starts at 0.3.

## Reporting bugs

Open an issue: <issue-tracker-url>. Include:
- `docker compose ps` output
- `docker compose logs bonobo-app | tail -200`
- The repro steps
- What you expected vs. what happened
```

- [ ] **Step 2: Commit**

```bash
git add docs/beta/known-issues.md
git commit -m "docs(beta): known-issues for 0.1.0-beta"
```

### Task 24: CHANGELOG entry

**Files:**
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Add a new top entry**

Insert at top, above any existing entries:

```markdown
## 0.1.0-beta — 2026-05-XX

First private beta. Self-hosted dev agent with chat, memory (semantic + keyword), web scraping, file read/write, terminal, OSC 633 typed blocks, and sandboxed tool execution.

**Bundle:** `bonobo-app` + Qdrant 1.12 + Meilisearch 1.11 + Crawl4AI 0.5, all via `docker compose up`.

**Known limitations:** no GPU/video bundled; HTTP only (no TLS); single-user auth; sandbox falls back to unconfined when unprivileged user namespaces are unavailable; schema not stable across beta versions. See [docs/beta/known-issues.md](docs/beta/known-issues.md).
```

(The date placeholder `2026-05-XX` will be set when we tag the release in Phase 5.)

- [ ] **Step 2: Commit**

```bash
git add CHANGELOG.md
git commit -m "docs(changelog): 0.1.0-beta entry"
```

---

## Phase 5 — Smoke test, fixups, tag (Track 5)

### Task 25: Provision a fresh test VM

- [ ] **Step 1: Spin up a fresh box**

Hetzner Cloud `cx22` (Ubuntu 24.04, ~$4/mo) is the recommended target. Or Multipass on a Mac:

```sh
multipass launch --name bonobo-smoke --cpus 2 --memory 4G --disk 20G 24.04
multipass shell bonobo-smoke
```

- [ ] **Step 2: Install Docker on the test VM**

```sh
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
exit && multipass shell bonobo-smoke
docker version
```

- [ ] **Step 3: Open a scratch file on the host for snags**

Create `/tmp/bonobo-smoke-snags.md` on the host (NOT in the repo). One bullet per friction point you hit.

### Task 26: Walk the README cold

- [ ] **Step 1: Clone the repo on the VM**

```sh
git clone <repo-url> && cd bonobo-terminal
```

Time the clock.

- [ ] **Step 2: Follow README quickstart verbatim**

Do NOT consult any other doc. If a step is ambiguous, log a snag and pick the most reasonable interpretation.

- [ ] **Step 3: First chat message**

When you reach "send a hello," time the clock again. Total elapsed: target ≤15 minutes from `git clone`.

### Task 27: Triage snags

- [ ] **Step 1: Classify each snag**

For each line in `/tmp/bonobo-smoke-snags.md`:
- **Cheap fix** (docs typo, env var rename, missing default, error-message clarity): fix and commit on the dev host, push, re-pull on the VM.
- **Expensive fix** (architectural, multi-day): document in `docs/beta/known-issues.md`.

- [ ] **Step 2: Apply cheap fixes**

For each cheap fix:
1. Edit on the dev host.
2. `git commit -m "fix(beta): <one-liner>"`.
3. `git push`.
4. On the VM: `git pull && docker compose build bonobo-app && docker compose up -d`.

- [ ] **Step 3: Verify the path is now clean**

Tear down on the VM: `docker compose down -v && cd .. && rm -rf bonobo-terminal`. Re-clone, re-walk. Should be ≤15 min, ≤0 manual fixups.

### Task 28: Tag the release

- [ ] **Step 1: Update CHANGELOG date**

Edit `CHANGELOG.md`: replace `2026-05-XX` with today's date.

```bash
git add CHANGELOG.md
git commit -m "docs(changelog): set 0.1.0-beta release date"
```

- [ ] **Step 2: Tag**

```bash
git tag -a 0.1.0-beta -m "Private beta — Docker Compose bundle"
git push --tags
```

- [ ] **Step 3: Tear down the test VM**

```sh
multipass delete bonobo-smoke && multipass purge
# or: hcloud server delete <server-id>
```

### Task 29: Send the invite

- [ ] **Step 1: Draft the message**

Use the template from the spec (Section 5 of the design doc, "Beta invite draft"). Customize:
- Replace `[link]` with the actual repo URL.
- Replace bugs `[link]` with the issue tracker URL.
- Add 1–2 sentences specific to each friend ("you said you'd been wanting to try X — this hits that").

- [ ] **Step 2: Pick the friends**

Aim for 3–5 initially. Send individually, not as a mass email.

- [ ] **Step 3: Set up a feedback channel**

Open a dedicated Signal/Slack/Discord channel or a GitHub Discussions section. Pin the known-issues link.

- [ ] **Step 4: Final commit (none expected, but check)**

```bash
git status
```

Expected: clean. The launch is done.

---

## Self-review notes

**Spec coverage:**
- Success criteria (spec § Scope & success criteria) → Tasks 14, 20, 26 (E2E paths).
- Track 1 type fixes → Tasks 1–2.
- Track 1 test clusters → Tasks 3–9.
- Track 1 WIP commit grouping → Task 10.
- Track 2 degraded path → Tasks 11–14.
- Track 3 Dockerfile / compose / entrypoint / .env → Tasks 15–20.
- Track 4 docs → Tasks 21–24.
- Track 5 smoke test → Tasks 25–29.
- Risks (spec § Risks & mitigations) → addressed inline (Task 5 escape valve, Task 17 sandbox probe, Task 18 `extra_hosts`).

**Known abstractions in this plan:**
- Task 5 cluster B intentionally doesn't enumerate every test — the cluster diagnosis is iterative.
- Task 11's `_resetCapabilitiesForTesting` / `initCapabilitiesForTesting` helpers are pattern-matched against the codebase but the exact names need confirmation in the first session step.

**Hard rule that overrides this plan:** any single task exceeding 3 hours triggers a stop + re-evaluation. The escape valves (revert install-pipeline, ship without GPU bundle, etc.) exist for a reason.
