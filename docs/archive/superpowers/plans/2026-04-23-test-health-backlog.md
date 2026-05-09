# Test Health Backlog — pre-existing failures surfaced by reliability roadmap

**Date:** 2026-04-23
**Status:** Scoping doc, not a commitment. Feeds a future "test health" roadmap session.
**Surfaced by:** `/implementation-review` after the test-suite reliability roadmap completed — the modelPortal suite is green (112/112), but `cd server && bun test` (full backend discovery) reports **123 failures across ~90 files**. These failures predate this session; none were introduced by Clusters 0/A/B/C.

## Why this backlog exists

The reliability roadmap was deliberately narrow-scoped to modelPortal. During execution I ran `bun test` end-to-end and noticed the failure count. Rather than scope-creep the roadmap, I'm capturing the failure landscape here so a future focused session can tackle it.

## Failure landscape — clustered by suite

Grouped by top-level `describe` block. One-letter tag assigns a probable root-cause category (see next section).

| Count | Suite | Tag |
|---:|---|---|
| 12 | `find_tool search algorithm` | T |
| 10 | `destructive-tier blocking` | T |
| 7 | `getRiskTier` | T |
| 7 | `curl write flag rejection` | T |
| 7 | `call_tool risk delegation` | T |
| 7 | `XML tool_call parsing` | S |
| 6 | `toolExecutor` | T |
| 5 | `ocli commands requiring approval` | T |
| 5 | `destructive pattern escalation` | T |
| 4 | `ssh_run safe-command auto-approval` | T |
| 4 | `read-only profile auto-approval` | T |
| 4 | `mcp2cli injection resistance` | T |
| 4 | `getRiskTier: exec_script commands-mode` | T |
| 3 | `ssh_script risk tier` | T |
| 3 | `shouldInjectCliContext` | T |
| 3 | `presetToArgs` | P |
| 3 | `preset batch size (VRAM optimization)` | P |
| 3 | `needsApproval` | T |
| 3 | `exec_script risk tier` | T |
| 2 | `selectTools` | T |
| 2 | `mcp2cli commands requiring approval` | T |
| 2 | `inner-call gate (integration)` | C |
| 2 | `conversationArchiver` | ? |
| 2 | `attemptLLMRequest` | ? |
| 2 | `ageToolResults` | ? |
| 2 | `MoE presets (--cpu-moe)` | P |
| 1 | `vision / mmproj` | P |
| 1 | `resolvePreset + presetToArgs integration` | P |
| 1 | `ocli use — restricted profile names` | T |
| 1 | `ocli help — restricted command names` | T |
| 1 | `knowledgeService` | ? |
| 1 | `getStreamConfig` | ? |
| 1 | `extractChainPlan` | C |
| 1 | `discoverable tools` | T |
| 1 | `MODEL_PRESETS` | P |
| 1 | `GET /api/huggingface/search` | D |
| 1 | `GET /api/huggingface/models/:id` | D |

**Tag legend:** T = tool-system schema drift; P = preset-data retuned; S = streaming/XML parse drift; C = exec_tool_chain related; D = deprecated v1 route shim; ? = needs investigation.

## Probable root causes (from spot-sampling)

### T — Tool-system schema drift (~80 failures, ~65%)

Sampled `find_tool search algorithm`: the test's inline `buildCatalog` helper at `server/src/__tests__/tools/meta/findTool.test.ts:64` crashes with `TypeError: undefined is not an object (evaluating 'g.tools')`. The test iterates a `groups` array expecting each `g` to have `.tools`. That shape no longer exists.

This is almost certainly fallout from the **toolbox-redesign PR** (merged 2026-04-21ish, PR #2) which reshaped `config/toolDefinitions.ts` + `config/toolDefs/`. Tests written against the old shape weren't updated.

**Expected fix:** update each test fixture/helper to match the new `toolDefinitions`/`builtinToolState` shape. Not architectural — just mechanical test data maintenance.

### P — Preset data retuned (~10 failures, ~8%)

Sampled `presetToArgs`: `Expected: "40"; Received: "999"` for `-ngl` arg. Preset JSON (`server/data/model-presets.json`) has been retuned — `gpuLayers` default, context sizes (65K → 32K), batch-size values — but test expectations still pin to old values.

**Expected fix:** refresh test expectations against current preset JSON. Or assert behavior (e.g., "gpuLayers arg is present") rather than exact values.

### S — Streaming / XML tool_call parsing (7 failures)

`XML tool_call parsing` block. Likely related to the native-tool-calling rework — tool call format shifted. Need deeper investigation before estimating.

### C — exec_tool_chain related (3 failures)

`inner-call gate (integration)` + `extractChainPlan`. The chain-scanner and plan-extractor have evolved; tests may reference old plan shape.

### D — Deprecated v1 route shims (2 failures)

`GET /api/huggingface/search`, `GET /api/huggingface/models/:id`. These routes are 308 redirects post-modelPortal-v2. The tests predate the v2 portal and assert old response shapes.

**Expected fix:** either update tests to assert the 308 redirect, OR delete the tests as part of #6 deferred work (remove shim files after one release cycle).

### ? — Needs investigation (8 failures)

`conversationArchiver`, `attemptLLMRequest`, `ageToolResults`, `knowledgeService`, `getStreamConfig`. Mixed — could be any of the above categories. Each needs one focused read.

## Suggested sequencing (if/when tackled)

**Cluster T-1: Tool definitions shape sync** (~2-3 hours)
- Read the current `config/toolDefinitions.ts` + `config/toolDefs/index.ts` structure.
- Write a small helper in test files that reads REAL tool definitions rather than reconstructing a fixture. Reduces drift vector going forward.
- Update ~20 test files' fixtures.
- Closes roughly 80 failures.

**Cluster P-1: Preset expectations refresh** (~1 hour)
- Update `modelPresets.test.ts` assertions to match current JSON defaults. Prefer shape assertions over value assertions where possible.
- Closes ~10 failures.

**Cluster D-1: Delete HF v1 route shim tests** (~30 min)
- Tests at `server/src/__tests__/routes/huggingface.test.ts` — assert the old v1 shape. Either re-purpose as 308-redirect assertions OR delete alongside Cluster E item #6 (deferred shim removal).
- Closes 2 failures.

**Cluster S-1 + C-1 + ?: Deep-dive** (~2 hours)
- XML parsing, chain scanner, and the 5 unclassified failures. Less mechanical.

**Total rough estimate: 5-6 focused hours across 2 sessions.**

## Why this matters for reliability

The modelPortal reliability roadmap's success criterion is "green suite reflects real portal health." While criterion is technically met for the modelPortal subset, the overall repo has an **89% test pass rate** (1234/1357). A future dev running `bun test` and seeing red may miss a real regression in the noise.

Recommended target: **100% pass on the modelPortal + routes subset** (already achieved), and a tracked burn-down on the other 123 failures. A single "test health push" session closes the T and D clusters — biggest ROI.

## Out of scope here

- Adding a CI pipeline. Running tests automatically is orthogonal to making the tests pass.
- Frontend tests. `src/` has zero tests today; separate initiative.
- E2E Playwright specs. `e2e/` is empty; separate initiative.
- Performance test flakiness. No flakiness observed in the sampled tests — failures are deterministic.

## Files of record

- Reliability roadmap (parent): `docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md`
- Test-infrastructure audit (Cluster B of the parent): in the same roadmap's Cluster B section
- This doc: `docs/superpowers/plans/2026-04-23-test-health-backlog.md`
