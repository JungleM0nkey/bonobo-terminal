# Unsloth Model Quality Improvements — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade KV cache to Q8_0 on smaller-quant presets (P0-B) and add Unsloth-recommended sampling parameters to all local presets with backend plumbing (P1).

**Architecture:** Pure config + plumbing change. New sampling fields on `ModelPreset` flow through `orchestrationPrep.ts` → `chatOrchestrator.ts` → `llmService.ts`. Preset defaults merge under frontend-provided values so frontend always wins. No frontend UI changes.

**Tech Stack:** Bun, TypeScript, Hono, Zod. Tests via `bun:test`.

**Spec:** `docs/superpowers/specs/2026-03-17-unsloth-model-quality-improvements.md`

---

### Task 1: Update KV cache and context size on Q4_K_M and Q6_K presets

**Files:**
- Modify: `server/src/config/modelPresets.ts:49-88`
- Test: `server/src/config/modelPresets.test.ts`

- [ ] **Step 1: Write failing test — verify Q4_K_M preset has Q8_0 KV and 40K context**

Add to `modelPresets.test.ts` inside the `MODEL_PRESETS` describe block:

```typescript
it("q4km preset uses q8_0 KV cache with 40K context", () => {
  const preset = findPreset("qwen3.5-9b-q4km")!;
  expect(preset.cacheTypeK).toBe("q8_0");
  expect(preset.cacheTypeV).toBe("q8_0");
  expect(preset.contextSize).toBe(40960);
});

it("q6k preset uses q8_0 KV cache with 32K context", () => {
  const preset = findPreset("qwen3.5-9b-q6k")!;
  expect(preset.cacheTypeK).toBe("q8_0");
  expect(preset.cacheTypeV).toBe("q8_0");
  expect(preset.contextSize).toBe(32768);
});

it("q8 presets keep q4_0 KV cache with 65K context", () => {
  const preset = findPreset("qwen3.5-9b-q8")!;
  expect(preset.cacheTypeK).toBe("q4_0");
  expect(preset.cacheTypeV).toBe("q4_0");
  expect(preset.contextSize).toBe(65536);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && bun test src/config/modelPresets.test.ts`
Expected: 3 failures — q4km and q6k still have `q4_0` and `65536`.

- [ ] **Step 3: Update preset values**

In `server/src/config/modelPresets.ts`, change the `qwen3.5-9b-q4km` preset (around line 54-67):

```typescript
contextSize: 40960,       // was 65536 — reduced to fit Q8_0 KV in 16GB VRAM
// ...
cacheTypeK: "q8_0",       // was "q4_0" — Unsloth: Qwen3.5 degrades with low-precision KV
cacheTypeV: "q8_0",       // was "q4_0"
```

Change the `qwen3.5-9b-q6k` preset (around line 74-87):

```typescript
contextSize: 32768,       // was 65536 — reduced to fit Q8_0 KV in 16GB VRAM
// ...
cacheTypeK: "q8_0",       // was "q4_0"
cacheTypeV: "q8_0",       // was "q4_0"
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && bun test src/config/modelPresets.test.ts`
Expected: All pass.

- [ ] **Step 5: Verify presetToArgs outputs correct cache flags**

The existing `presetToArgs` test checks for `-fa` and `--jinja`. Verify manually that `presetToArgs(findPreset("qwen3.5-9b-q4km")!)` includes `--cache-type-k q8_0 --cache-type-v q8_0 -c 40960`. No new test needed — `presetToArgs` already reads from the preset object.

Run: `cd server && bun test src/config/modelPresets.test.ts`
Expected: All pass (no changes to presetToArgs logic).

- [ ] **Step 6: Commit**

```bash
git add server/src/config/modelPresets.ts server/src/config/modelPresets.test.ts
git commit -m "feat(presets): upgrade KV cache to Q8_0 on Q4_K_M and Q6_K presets

Unsloth warns Qwen3.5 degrades accuracy with low-precision KV cache.
Upgrade Q4_K_M to Q8_0 KV (context 65K→40K) and Q6_K to Q8_0 KV
(context 65K→32K). Q8_0 model presets stay on Q4_0 KV due to VRAM."
```

---

### Task 2: Add sampling parameter fields to ModelPreset interface and preset objects

**Files:**
- Modify: `server/src/config/modelPresets.ts:10-44` (interface), `:48-148` (preset objects)
- Test: `server/src/config/modelPresets.test.ts`

- [ ] **Step 1: Write failing test — verify presets carry sampling params**

Add to `modelPresets.test.ts`:

```typescript
describe("preset sampling parameters", () => {
  it("all local Qwen3.5 presets have Unsloth-recommended sampling defaults", () => {
    const qwenIds = [
      "qwen3.5-9b-q4km", "qwen3.5-9b-q6k",
      "qwen3.5-9b-q8", "qwen3.5-9b-uncensored-q8",
    ];
    for (const id of qwenIds) {
      const p = findPreset(id)!;
      expect(p.temperature).toBe(0.7);
      expect(p.topK).toBe(20);
      expect(p.topP).toBe(0.8);
      expect(p.minP).toBe(0.0);
      expect(p.presencePenalty).toBe(1.5);
      expect(p.repeatPenalty).toBe(1.0);
    }
  });

  it("omnicoder preset has precise coding sampling defaults", () => {
    const p = findPreset("omnicoder-9b-q8")!;
    expect(p.temperature).toBe(0.6);
    expect(p.topK).toBe(20);
    expect(p.topP).toBe(0.95);
    expect(p.presencePenalty).toBe(0.0);
    expect(p.repeatPenalty).toBe(1.0);
  });

  it("remote presets do not have sampling params set", () => {
    const remote = ALL_PRESETS.filter((p) => p.remote);
    for (const p of remote) {
      expect(p.temperature).toBeUndefined();
      expect(p.topK).toBeUndefined();
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && bun test src/config/modelPresets.test.ts`
Expected: Fails — `temperature`, `topK`, etc. are undefined on all presets.

- [ ] **Step 3: Add fields to ModelPreset interface**

In `server/src/config/modelPresets.ts`, add after the `nativeToolCalling` field (around line 32):

```typescript
  // --- Sampling parameter defaults (Unsloth-recommended for Qwen3.5) ---
  temperature?: number;
  topK?: number;
  topP?: number;
  minP?: number;
  presencePenalty?: number;
  repeatPenalty?: number;
```

- [ ] **Step 4: Add sampling values to all local presets**

Add these fields to each of the four Qwen3.5 preset objects (`qwen3.5-9b-q4km`, `qwen3.5-9b-q6k`, `qwen3.5-9b-q8`, `qwen3.5-9b-uncensored-q8`):

```typescript
    temperature: 0.7,
    topK: 20,
    topP: 0.8,
    minP: 0.0,
    presencePenalty: 1.5,
    repeatPenalty: 1.0,
```

Add these to the `omnicoder-9b-q8` preset:

```typescript
    temperature: 0.6,
    topK: 20,
    topP: 0.95,
    minP: 0.0,
    presencePenalty: 0.0,
    repeatPenalty: 1.0,
```

Remote presets: no changes.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && bun test src/config/modelPresets.test.ts`
Expected: All pass.

- [ ] **Step 6: Commit**

```bash
git add server/src/config/modelPresets.ts server/src/config/modelPresets.test.ts
git commit -m "feat(presets): add Unsloth-recommended sampling parameters to local presets

Qwen3.5 instruct: temp=0.7, top_k=20, top_p=0.8, presence_penalty=1.5.
OmniCoder coding: temp=0.6, top_k=20, top_p=0.95, presence_penalty=0.0.
All presets set repeat_penalty=1.0 (disabled) to avoid compounding with
presence_penalty."
```

---

### Task 3: Add `topK` and `presencePenalty` to the LLM request pipeline

**Files:**
- Modify: `server/src/services/llmService.ts:54-68` (ChatCompletionRequest), `:70-95` (ChatCompletionOptions), `:125-129` (body construction)
- Modify: `server/src/services/orchestrationPrep.ts:185-191` (SamplingParams)

- [ ] **Step 1: Add fields to `SamplingParams` in `orchestrationPrep.ts`**

In `server/src/services/orchestrationPrep.ts`, update the `SamplingParams` interface (line 185-191):

```typescript
export interface SamplingParams {
  temperature?: number;
  topP?: number;
  minP?: number;
  repeatPenalty?: number;
  topK?: number;
  presencePenalty?: number;
  seed?: number;
}
```

- [ ] **Step 2: Add fields to `ChatCompletionRequest` in `llmService.ts`**

In `server/src/services/llmService.ts`, add to the `ChatCompletionRequest` interface (after line 63):

```typescript
  top_k?: number;
  presence_penalty?: number;
```

- [ ] **Step 3: Add fields to `ChatCompletionOptions` in `llmService.ts`**

Add to the `ChatCompletionOptions` interface (after line 77):

```typescript
  topK?: number;
  presencePenalty?: number;
```

- [ ] **Step 4: Wire new fields into body construction in `streamChatCompletion`**

In `server/src/services/llmService.ts`, after line 129 (`if (opts.seed != null) body.seed = opts.seed;`), add:

```typescript
  if (opts.topK != null) body.top_k = opts.topK;
  if (opts.presencePenalty != null) body.presence_penalty = opts.presencePenalty;
```

- [ ] **Step 5: Verify no type errors**

Run: `cd server && bun run typecheck`
Expected: No new errors (pre-existing ones in index.ts and streamInterceptor.ts are OK).

- [ ] **Step 6: Commit**

```bash
git add server/src/services/llmService.ts server/src/services/orchestrationPrep.ts
git commit -m "feat(llm): add top_k and presence_penalty to LLM request pipeline

Extends SamplingParams, ChatCompletionOptions, and ChatCompletionRequest
with topK/presencePenalty. Wires them into streamChatCompletion body
using the same null-guard pattern as existing params."
```

---

### Task 4: Add `top_k` and `presence_penalty` to Zod validation in chat routes

**Files:**
- Modify: `server/src/routes/chat.ts:47-58` (Zod schema), `:81` (samplingParams construction), `:148-163` (upload route FormData parsing)
- Test: `server/src/routes/chat.test.ts`

- [ ] **Step 1: Write failing test — verify new params are accepted**

Add to `server/src/routes/chat.test.ts` after the existing sampling params test (around line 117):

```typescript
it("accepts top_k and presence_penalty sampling params", async () => {
  const res = await app.request("/api/chat", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      message: "test new sampling params",
      conversationId: "val-conv-new-sampling",
      top_k: 20,
      presence_penalty: 1.5,
    }),
  });
  if (res.status === 400) {
    const body = await res.json() as Record<string, unknown>;
    // Should not be a validation error — only model readiness errors are OK
    expect(body.error).toMatch(/Model is|API key/);
  } else {
    expect(res.status).not.toBe(400);
  }
});

it("rejects out-of-range top_k (-1) with 400", async () => {
  const res = await app.request("/api/chat", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      message: "test top_k",
      conversationId: "val-conv-topk",
      top_k: -1,
    }),
  });
  expect(res.status).toBe(400);
});

it("rejects out-of-range presence_penalty (5.0) with 400", async () => {
  const res = await app.request("/api/chat", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      message: "test presence",
      conversationId: "val-conv-presence",
      presence_penalty: 5.0,
    }),
  });
  expect(res.status).toBe(400);
});
```

- [ ] **Step 2: Run test to verify rejection tests fail**

Run: `cd server && bun test src/routes/chat.test.ts`
Expected: The "accepts" test may pass (Zod strips unknown keys by default), but the "rejects out-of-range" tests for `top_k` and `presence_penalty` will pass vacuously since the keys are stripped before validation. The real red-green signal comes after Step 3 when we add the schema fields — the rejection tests then validate actual range enforcement.

- [ ] **Step 3: Add new params to Zod schema**

In `server/src/routes/chat.ts`, add to `chatRequestSchema` (after line 56):

```typescript
  top_k: z.number().int().min(0).max(100).optional(),
  presence_penalty: z.number().min(-2).max(3).optional(),
```

- [ ] **Step 4: Destructure and include in samplingParams**

Update the destructuring (line 78-80):

```typescript
const {
  message, conversationId, model, history,
  temperature, top_p, min_p, repeat_penalty, seed,
  top_k, presence_penalty,
} = parsed.data;
const samplingParams = {
  temperature, topP: top_p, minP: min_p, repeatPenalty: repeat_penalty, seed,
  topK: top_k, presencePenalty: presence_penalty,
};
```

- [ ] **Step 5: Update the upload route FormData parsing**

In `server/src/routes/chat.ts`, after the existing FormData sampling param parsing (around line 152), add:

```typescript
const rawTopK = formData.get("top_k") ? Number(formData.get("top_k")) : undefined;
const rawPresence = formData.get("presence_penalty") ? Number(formData.get("presence_penalty")) : undefined;
```

And update the `samplingParams` object (around line 157-163) to include:

```typescript
const samplingParams = {
  temperature: clamp(rawTemp, 0, 2),
  topP: clamp(rawTopP, 0, 1),
  minP: clamp(rawMinP, 0, 1),
  repeatPenalty: clamp(rawRepeat, 0, 3),
  seed: rawSeed != null && Number.isInteger(rawSeed) ? rawSeed : undefined,
  topK: rawTopK != null && Number.isInteger(rawTopK) ? clamp(rawTopK, 0, 100) : undefined,
  presencePenalty: clamp(rawPresence, -2, 3),
};
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `cd server && bun test src/routes/chat.test.ts`
Expected: All pass.

- [ ] **Step 7: Commit**

```bash
git add server/src/routes/chat.ts server/src/routes/chat.test.ts
git commit -m "feat(chat): accept top_k and presence_penalty in chat API

Adds Zod validation for top_k (int, 0-100) and presence_penalty
(float, -2 to 3) to both JSON and multipart chat routes."
```

---

### Task 5: Implement preset-default merge in prepareOrchestration

**Files:**
- Modify: `server/src/services/orchestrationPrep.ts` (inside `prepareOrchestration()`)
- Modify: `server/src/routes/chat.ts:81-89` (pass samplingParams into prepareOrchestration)

This is the key integration step: when the frontend doesn't send explicit sampling values, fill them from the active preset.

- [ ] **Step 1: Add `samplingParams` to `PreOrchestrationParams`**

In `server/src/services/orchestrationPrep.ts`, add to the `PreOrchestrationParams` interface (around line 199-206):

```typescript
  /** Frontend-provided sampling params (may be sparse — preset defaults fill gaps). */
  samplingParams?: SamplingParams;
```

- [ ] **Step 2: Add `samplingParams` to `PreOrchestrationResult`**

Add to the `PreOrchestrationResult` interface (around line 208-220):

```typescript
  /** Merged sampling params: frontend overrides → preset defaults. */
  samplingParams: SamplingParams;
```

- [ ] **Step 3: Implement the merge inside `prepareOrchestration()`**

Inside the `prepareOrchestration()` function, after the preset is resolved (it uses `findPreset(model)` or similar), add the merge logic. Find the spot where `preset` is available and add:

```typescript
// Merge sampling: frontend-provided values override preset defaults
const presetSampling: SamplingParams = preset ? {
  temperature: preset.temperature,
  topP: preset.topP,
  topK: preset.topK,
  minP: preset.minP,
  repeatPenalty: preset.repeatPenalty,
  presencePenalty: preset.presencePenalty,
} : {};
const mergedSampling: SamplingParams = { ...presetSampling, ...params.samplingParams };
// Strip undefined values so downstream null-guards work correctly
for (const key of Object.keys(mergedSampling) as (keyof SamplingParams)[]) {
  if (mergedSampling[key] === undefined) delete mergedSampling[key];
}
```

Include `samplingParams: mergedSampling` in the returned `PreOrchestrationResult`.

- [ ] **Step 4: Update chat routes to pass samplingParams into prepareOrchestration and read them back**

In `server/src/routes/chat.ts`, update the `prepareOrchestration()` call (around line 84-89):

```typescript
const prep = await prepareOrchestration({
  message,
  conversationId,
  model,
  history,
  samplingParams,
});
```

Then update the `orchestrateChat()` call (around line 101-120) to use `prep.result.samplingParams` instead of the locally-constructed `samplingParams`:

```typescript
samplingParams: prep.result.samplingParams,
```

Do the same in the upload route — pass `samplingParams` into `prepareOrchestration()` and use `prep.result.samplingParams` in `orchestrateChat()`.

- [ ] **Step 5: Verify no type errors**

Run: `cd server && bun run typecheck`
Expected: No new errors.

- [ ] **Step 6: Run all tests**

Run: `cd server && bun test`
Expected: All pass. The existing tests don't mock `prepareOrchestration` internals, so no test updates needed here — the chat.test.ts tests from Task 4 already validate the full flow.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/orchestrationPrep.ts server/src/routes/chat.ts
git commit -m "feat(orchestration): merge preset sampling defaults with frontend params

prepareOrchestration() now accepts samplingParams from the frontend,
merges them with the active preset's defaults (frontend wins), and
returns the merged result. Both /chat and /chat/upload routes updated."
```

---

### Task 6: Run full test suite and typecheck

**Files:** None modified — verification only.

- [ ] **Step 1: Run full backend test suite**

Run: `cd server && bun test`
Expected: All tests pass.

- [ ] **Step 2: Run backend typecheck**

Run: `cd server && bun run typecheck`
Expected: No new errors (pre-existing ones in index.ts and streamInterceptor.ts are OK).

- [ ] **Step 3: Run frontend typecheck**

Run: `cd /home/ishevchenko/terminal-assistant/src && ../node_modules/.bin/tsc --noEmit`
Expected: No new errors. Frontend was not modified, so this is a safety check.

- [ ] **Step 4: Smoke test**

Start the dev server (`bun run dev`), switch to the Q4_K_M preset in the UI, and send a message that triggers tool calling (e.g. "list files in the current directory"). Verify:
1. llama-server starts with `--cache-type-k q8_0 --cache-type-v q8_0 -c 40960`
2. Tool call triggers correctly with well-formed JSON
3. Response completes without errors

- [ ] **Step 5: Final commit (if any fixups needed)**

Only if smoke test reveals issues that need fixing.
