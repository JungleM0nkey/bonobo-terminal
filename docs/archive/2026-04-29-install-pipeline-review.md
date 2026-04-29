# `install-pipeline` Branch Review — 2026-04-29

Code review of the 20-commit `install-pipeline` branch (base `10a292a`,
HEAD `31a8e59`). Companion to `2026-04-29-auto-install-tune-pipeline.md`.

## Status snapshot

- **Tests:** 47 install-pipeline + tools tests pass in isolation
  (`bun test src/__tests__/services/modelPortal/installPipeline src/__tests__/tools/models`).
- **Typecheck:** backend + frontend clean.
- **Full suite:** 37 pre-existing failures from `mock.module` cross-test
  contamination (unrelated to this branch).

---

## 🔴 Blockers — feature won't work end-to-end

### 1. The four new tools are unreachable by the model

`install_model_for_hardware`, `pick_optimal_quant`, `auto_tune_preset`, and
`swap_active_model` are registered with `registerTool()` and listed in
`server/data/tool-definitions.json` (drift assertion happy), but they appear
in **none** of:

- `server/src/services/tools/toolRouter.ts:66` — `TOOL_TRIGGERS`
- `server/src/services/tools/toolRouter.ts:24` — `ALWAYS_ON_TOOLS`
- `server/src/services/tools/toolRouter.ts:36` — `DISCOVERABLE_TOOL_NAMES`
- `server/src/tools/meta/findTool.ts:30` — `buildCatalog()` groups

The chat orchestrator will never inject them; `find_tool` won't surface
them. **The user prompt "install latest qwen3.6 and tune it" cannot reach
`install_model_for_hardware`.**

**Fix:**

1. Add a `MODEL_INSTALL_TOOLS` bucket export in
   `server/src/config/toolDefs/index.ts`:

   ```ts
   export const MODEL_INSTALL_TOOLS = byName(
     "install_model_for_hardware",
     "pick_optimal_quant",
     "auto_tune_preset",
     "swap_active_model",
   );
   ```

2. Add a `TOOL_TRIGGERS` entry in `server/src/services/tools/toolRouter.ts`:

   ```ts
   {
     label: "model-install",
     pattern:
       /\b(install|download|tune|swap|activate)\b.*\b(model|gguf|llama|qwen|mistral|gemma|deepseek|quant)\b|\b(qwen|llama|mistral|gemma|deepseek)[-_\s]?\d/i,
     tools: MODEL_INSTALL_TOOLS,
   },
   ```

3. Add the bucket to `findTool.ts`'s `groups` array.
4. Extend `src/__tests__/services/tools/toolRouter.test.ts` to assert the
   trigger fires for "install qwen3.6", "swap to llama-8b", etc.

### 2. `installRunsRoutes` is not mounted

No `app.route("/api", installRunsRoutes)` in `server/src/bootstrap/app.ts`.
The bootstrap files are entirely untracked WIP, so the route file ships
dead until the user commits bootstrap and adds the mount.

**Fix:** when bootstrap WIP lands, add:

```ts
import { installRunsRoutes } from "../routes/models/catalog/installRuns.js";
// ...
app.route("/api", installRunsRoutes);
```

### 3. SSE will 401 in production

`src/services/installRunsApi.ts:71` puts the auth token in `?token=`, but
`server/src/bootstrap/app.ts:73-77` only honors query-token for paths
starting with `/api/media/`. EventSource cannot send headers, so
`useInstallRun.ts` will always hit Unauthorized.

**Fix — pick one:**

- **(a)** Extend the query-token allow-list in `bootstrap/app.ts`:

  ```ts
  const queryToken =
    c.req.path.startsWith("/api/media/") ||
    /^\/api\/install-runs\/[^/]+\/sse$/.test(c.req.path)
      ? c.req.query("token") ?? null
      : null;
  ```

- **(b)** Replace EventSource in `src/hooks/useInstallRun.ts` with
  fetch + manual SSE parse, mirroring
  `src/components/knowledge-map/useKnowledgeMapStream.ts`. Heavier change
  but matches the existing pattern.

---

## 🟠 High — functional but degraded

### 4. `<InstallProgressCard>` not mounted

Component exists at `src/views/models/components/InstallProgressCard.tsx`
but no parent imports it. Users cannot see install progress.
(Was deferred — surfacing for visibility.)

### 5. Auto-pick rule is too narrow

`server/src/services/modelPortal/installPipeline/phases/resolveCandidate.ts:16-26`
flags `official` only when the query literally contains the family name
(qwen / llama / mistral / gemma / deepseek). Queries like "8B coder model"
or "the latest reasoning model" will always halt for clarification, even
when one repo is obviously the right pick.

---

## 🟡 Medium — correctness & style

### 6. Download phase may race finalize against verify

`phases/download.ts:61` breaks the poll loop on `bundle.status === "complete"
|| "verifying"` then calls `finalizeBundle`. If `finalizeBundle` is not
idempotent against an in-flight SHA verification, this is a race. Either
verify safety or wait for `complete` only.

### 7. `install_model_for_hardware` risk tier may undersell blast radius

Currently `write` (`commandRisk.ts:59`). The tool runs a 10+ minute
pipeline that swaps the active model and writes preset overrides. The
"write" approval badge doesn't communicate this. Consider `destructive`
or a custom approval description string.

### 8. KV-reserve heuristic is calibrated for 8B GQA

`phases/selectQuant.ts:73-79` uses `ctx × layers × 4096 bytes`. For 70B+
models with more KV heads and larger head dims, this underestimates by
~3-4× and may pick a quant that OOMs under load. Acceptable for v1;
flag for follow-up if/when 70B installs are common.

---

## 🟢 Low — cleanup

### 9. Deep imports across the install-pipeline barrel

Tools and routes import from `installPipeline/store/installRunsDb.js`,
`phases/autotuneBrain.js` directly. Inside the `modelPortal` package this
is acceptable; only `pickTuningBrain` reaches across submodules. Tighten
the barrel surface in `installPipeline/index.ts` if you want to be strict.

### 10. `extractWsToken` (services/auth.ts:80) is `@deprecated`

But its query-token reading is exactly the pattern needed for blocker #3,
fix (a). Either revive it or inline the read.

### 11. Redundant `signal.aborted` checks at the top of every phase

The driver (`pipeline.ts:101`) already handles abort before invoking the
phase fn. Cheap defense-in-depth, harmless — leave or remove, no impact.

---

## What is committed and working

- State machine driver + 6 phase implementations
  (resolve / select / download / bench / tune / activate)
- SQLite store with restart-orphan recovery (`resumeOrphans`)
- Pure quant selector with KV-cache headroom + quality knob + tests
- 4 macro/raw tools (registered + risk-tiered + JSON entries — but
  unreachable, see blocker #1)
- `/api/install-runs/*` routes (built, **not mounted**)
- `<InstallProgressCard>` + `useInstallRun` hook + `installRunsApi` client
  (built, **not mounted**, **SSE auth broken**)
- Test count drift assertion bumped 42 → 46

## Recommended ship order

1. **Blocker #1** — wire toolRouter + findTool. Without this the LLM
   literally cannot use anything else here.
2. **Blocker #3** — SSE query-token carve-out OR rewrite hook with fetch.
3. **Blocker #2** — after user commits bootstrap WIP, mount
   `installRunsRoutes` + `resumeInstallOrphans`.
4. Mount `<InstallProgressCard>` in `InstalledTab.tsx`.
5. Live integration test (downloads several GB; flag-gated).
6. CLAUDE.md / README.md updates.
