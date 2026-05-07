# Unsloth-Informed Model Quality Improvements

**Date:** 2026-03-17
**Status:** Draft
**Priority:** P0-P1 (implement now), P2-P3 (documented backlog)

## Background

Research into Unsloth's documentation and ecosystem revealed three immediate improvements to Bonobo Terminal's local LLM stack, plus several longer-term fine-tuning opportunities.

Key findings from the research:
- Unsloth fixed a **tool calling chat template bug** in Qwen3.5 on Feb 27, 2026 (`tool_call.arguments is defined` → `is mapping`). All pre-Feb-27 GGUFs have the broken template.
- Unsloth explicitly warns that **Qwen3.5 degrades accuracy with lower-precision KV cache**. Recommends `--cache-type-k q8_0 --cache-type-v q8_0`.
- Unsloth published **model-specific sampling parameters** for Qwen3.5 that differ from llama-server defaults.
- Unsloth Dynamic 2.0 (`UD-*_XL`) GGUFs are **NOT compatible with ik_llama.cpp** when they contain f16 tensors. Standard quants are fine.
- **QLoRA is not recommended for Qwen3.5** due to higher-than-normal quantization differences. bf16 LoRA is preferred (needs 22 GB for 9B).

Sources:
- https://unsloth.ai/docs/models/qwen3.5
- https://unsloth.ai/docs/models/qwen3.5/fine-tune
- https://unsloth.ai/docs/basics/unsloth-dynamic-2.0-ggufs
- https://unsloth.ai/docs/basics/tool-calling-guide-for-local-llms
- https://huggingface.co/unsloth/Qwen3.5-9B-GGUF

---

## P0-A: Download Unsloth Qwen3.5 GGUFs (Manual — DONE)

**Problem:** Pre-Feb-27 Qwen3.5 GGUFs have a broken Jinja tool calling template. The template used `tool_call.arguments is defined` instead of `tool_call.arguments is mapping`, which can cause crashes or garbage output when tool call arguments are malformed.

**Action:** Manual download from `unsloth/Qwen3.5-9B-GGUF` on HuggingFace. Replace all three local GGUF files:
- `~/models/Qwen3.5-9B-Q8_0.gguf` (9.53 GB)
- `~/models/Qwen3.5-9B-Q6_K.gguf` (7.46 GB)
- `~/models/Qwen3.5-9B-Q4_K_M.gguf` (5.68 GB)

**Status:** Complete. Models re-downloaded from Unsloth's HuggingFace repo.

**Verification:** Run a tool calling test via the UI — confirm `exec_command`, `read_file`, and `search_code` trigger correctly with well-formed JSON arguments.

---

## P0-B: Upgrade KV Cache to Q8_0 on Smaller Quant Presets

**Problem:** All 5 local presets use `cacheTypeK: "q4_0"` / `cacheTypeV: "q4_0"`. Unsloth explicitly warns that Qwen3.5 degrades accuracy with lower-precision KV cache. Q4_0 was originally chosen (in `audit-llama-crashes.md`) to prevent VRAM OOM at 65K context with the Q8_0 model (9.5 GB model + 14 GB KV Q8_0 = OOM on 16 GB GPU).

**Approach:** Upgrade KV cache to Q8_0 on presets where VRAM allows it, reducing context size to fit. Q8_0 model presets stay on Q4_0 KV with 65K context since there's no room.

### VRAM Budget (RTX 5070 Ti — 16 GB)

KV cache size formula: `context_size * n_layers * 2 * (n_kv_heads * head_dim) * bytes_per_element`
For Qwen3.5-9B at Q8_0 KV: ~0.215 GB per 1K context tokens.
For Qwen3.5-9B at Q4_0 KV: ~0.107 GB per 1K context tokens.

| Preset | Model | KV Type | Context | KV Size | Total | Headroom |
|--------|-------|---------|---------|---------|-------|----------|
| `qwen3.5-9b-q4km` | 5.7 GB | **Q8_0** | **40K** | ~8.6 GB | ~14.3 GB | 1.7 GB |
| `qwen3.5-9b-q6k` | 7.5 GB | **Q8_0** | **32K** | ~6.9 GB | ~14.4 GB | 1.6 GB |
| `qwen3.5-9b-q8` | 9.5 GB | Q4_0 | 65K | ~7.0 GB | ~16.5 GB | tight |
| `qwen3.5-9b-uncensored-q8` | 9.5 GB | Q4_0 | 65K | ~7.0 GB | ~16.5 GB | tight |
| `omnicoder-9b-q8` | 9.5 GB | Q4_0 | 65K | ~7.0 GB | ~16.5 GB | tight |

### Changes to `modelPresets.ts`

**`qwen3.5-9b-q4km`:**
- `cacheTypeK`: `"q4_0"` → `"q8_0"`
- `cacheTypeV`: `"q4_0"` → `"q8_0"`
- `contextSize`: `65536` → `40960`

**`qwen3.5-9b-q6k`:**
- `cacheTypeK`: `"q4_0"` → `"q8_0"`
- `cacheTypeV`: `"q4_0"` → `"q8_0"`
- `contextSize`: `65536` → `32768`

**Q8_0 presets (q8, uncensored-q8, omnicoder-9b-q8):** No change.

### Trade-offs

- Q4_K_M loses 25K context tokens (65K → 40K) but gains higher-fidelity KV cache for better tool calling accuracy.
- Q6_K loses 33K context tokens (65K → 32K) — same trade-off, still generous for most interactions.
- Smart context trimming (`contextManager.ts`) already handles conversations exceeding context budget, so smaller context windows are well-supported.

---

## P1: Add Sampling Parameters to Model Presets

**Problem:** Presets don't carry sampling parameters. llama-server uses its own defaults, and the frontend sends whatever the user hasn't changed. Unsloth published Qwen3.5-specific recommendations that differ significantly from generic defaults (notably `top_k=20` and `presence_penalty=1.5`).

### Unsloth Recommended Parameters

**Non-thinking instruct mode (general):**
`temperature=0.7, top_p=0.8, top_k=20, min_p=0.0, presence_penalty=1.5`

**Non-thinking instruct mode (precise coding):**
`temperature=0.6, top_p=0.95, top_k=20, min_p=0.0, presence_penalty=0.0`

### `presence_penalty` vs `repeat_penalty`

The codebase currently uses `repeat_penalty` (llama.cpp native — multiplies logit penalty for repeated tokens, default 1.1). Unsloth recommends `presence_penalty` (OpenAI API style — adds a flat penalty for tokens that have appeared). These are distinct mechanisms, and having both active simultaneously produces compounding repetition suppression.

**Decision:** Use `presence_penalty` as recommended by Unsloth. Explicitly disable `repeat_penalty` (set to `1.0`, which is no-op) on presets that use `presence_penalty`, to prevent double-penalizing. llama-server's OpenAI-compatible endpoint supports `presence_penalty` natively.

### Interface Changes

Extend `ModelPreset` in `modelPresets.ts`:

```typescript
// New optional fields
temperature?: number;
topK?: number;
topP?: number;
minP?: number;
presencePenalty?: number;
repeatPenalty?: number;  // Explicitly set to 1.0 when presencePenalty is used
```

Add to `ChatCompletionRequest` in `llmService.ts`:

```typescript
top_k?: number;
presence_penalty?: number;
```

Add to `ChatCompletionOptions` in `llmService.ts`:

```typescript
topK?: number;
presencePenalty?: number;
```

### Preset Values

| Preset | temp | top_k | top_p | min_p | presence_penalty | repeat_penalty | Rationale |
|--------|------|-------|-------|-------|-----------------|---------------|-----------|
| `qwen3.5-9b-q4km` | 0.7 | 20 | 0.8 | 0.0 | 1.5 | 1.0 | General instruct |
| `qwen3.5-9b-q6k` | 0.7 | 20 | 0.8 | 0.0 | 1.5 | 1.0 | General instruct |
| `qwen3.5-9b-q8` | 0.7 | 20 | 0.8 | 0.0 | 1.5 | 1.0 | General instruct |
| `qwen3.5-9b-uncensored-q8` | 0.7 | 20 | 0.8 | 0.0 | 1.5 | 1.0 | General instruct |
| `omnicoder-9b-q8` | 0.6 | 20 | 0.95 | 0.0 | 0.0 | 1.0 | Precise coding (params are an educated guess — OmniCoder is not Qwen3.5 and should be validated empirically) |

Remote presets (Synthetic) are unchanged — the remote API handles its own sampling.

### Backend Integration

**Merge location:** In `prepareOrchestration()` (`orchestrationPrep.ts`), merge preset sampling defaults under the frontend-provided values: `{ ...presetDefaults, ...frontendParams }`, so frontend values always win.

Fallback chain: **frontend explicit → preset default → llama-server default**.

**Changes required across the request path:**

1. `modelPresets.ts` — Add new fields to `ModelPreset` interface and preset objects.
2. `llmService.ts` — Add `top_k` and `presence_penalty` to `ChatCompletionRequest`, add `topK` and `presencePenalty` to `ChatCompletionOptions`, wire them into `streamChatCompletion` body construction.
3. `orchestrationPrep.ts` — Add `topK` and `presencePenalty` to `SamplingParams`, implement preset-default merge in `prepareOrchestration()`.
4. `chat.ts` — Add `top_k` and `presence_penalty` to the Zod validation schema so the frontend can optionally override them.

### Frontend Integration

No new UI controls. `ModelPanel.tsx` can display the preset's recommended params for visibility, but the user doesn't need to tweak them. The preset defaults are injected automatically by the backend.

---

## P2-P3: Future Work (Backlog)

### P2: Tool Calling SFT Dataset

**Rationale:** Fine-tuning Qwen3.5 on your tool definitions and expected usage patterns could meaningfully improve tool selection accuracy and argument formatting over the generic instruct model. The BFCL-V4 baseline score is 66.1 for 9B — there's room to improve.

**Prerequisites:** Collect tool calling logs from production usage (successful calls with correct args). Need 1,000+ examples in ChatML format covering all tools (count varies dynamically per request, 8-16 from the full pool), including negative examples (queries that should NOT trigger tools).

**Effort:** 1-2 days to build the dataset from logs + manual curation. Training itself is fast (~1 hour on a cloud A100).

**Approach:** SFT with Unsloth using ChatML format. Export to GGUF Q8_0. Dataset format:
```json
{"messages": [
  {"role": "system", "content": "..."},
  {"role": "user", "content": "find all TypeScript files with auth"},
  {"role": "assistant", "content": null, "tool_calls": [{"type": "function", "function": {"name": "search_code", "arguments": "{\"query\": \"auth\", \"file_pattern\": \"*.ts\"}"}}]},
  {"role": "tool", "content": "{...results...}"},
  {"role": "assistant", "content": "I found 12 TypeScript files..."}
]}
```

**References:**
- https://unsloth.ai/docs/basics/tool-calling-guide-for-local-llms
- https://unsloth.ai/docs/models/qwen3.5/fine-tune
- Dataset: `Salesforce/xlam-function-calling-60k` as base, augmented with custom tools

### P2: Unsloth Studio Evaluation

**Rationale:** Unsloth Studio (announced 2026-03-17) provides a GUI for fine-tuning with auto-dataset creation from documents. Could dramatically lower the barrier to creating custom tool-calling models. Runs locally or in Colab.

**Prerequisites:** Wait for Studio to stabilize (currently beta). Requires Python environment with `unsloth` package.

**Effort:** 2-4 hours to evaluate once stable.

**References:**
- https://unsloth.ai/docs/new/studio/chat

### P2: FP8 LoRA Exploration

**Rationale:** RTX 5070 Ti supports FP8 natively. Unsloth's FP8 training claims 60% less VRAM vs standard. This could enable bf16-quality LoRA fine-tuning of Qwen3.5-9B on your 16 GB GPU, sidestepping the QLoRA quality warning. Currently uncharted — no published benchmarks for 5070 Ti + FP8 + 9B.

**Prerequisites:** Unsloth with FP8 support (`load_in_fp8=True`), CUDA 12.x, PyTorch 2.9+.

**Effort:** Experimental — 1-2 days to set up and benchmark.

**References:**
- https://unsloth.ai/docs/get-started/reinforcement-learning-rl-guide/fp8-reinforcement-learning

### P3: Qwen3.5-4B Fast Tool-Calling Preset

**Rationale:** Unsloth recommends bf16 LoRA (not QLoRA) for Qwen3.5. At 16 GB VRAM, only 4B fits for bf16 LoRA training (~10 GB). A fine-tuned 4B model specifically optimized for your tool definitions could be faster than 9B while maintaining tool-calling accuracy through specialization.

**Prerequisites:** Tool calling SFT dataset (P2). Cloud or local training infrastructure.

**Effort:** 1-2 days training + evaluation.

**References:**
- https://unsloth.ai/docs/get-started/fine-tuning-for-beginners/unsloth-requirements (VRAM table)
- Qwen3.5-4B LoRA notebook: https://colab.research.google.com/github/unslothai/notebooks/blob/main/nb/Qwen3_5_(4B)_Vision.ipynb

### P3: FunctionGemma as Tool-Call Router

**Rationale:** Google's FunctionGemma (270M) is a tiny model specifically for function calling, running on 550 MB RAM. Could serve as a lightweight tool-call classifier alongside the main 9B — the 9B generates responses, FunctionGemma decides which tool to call. Would require architectural changes to the tool calling flow.

**Prerequisites:** Download and evaluate FunctionGemma accuracy on your tool definitions. Architectural design for dual-model tool routing.

**Effort:** 2-3 days (architecture + integration).

**References:**
- https://unsloth.ai/docs/models/tutorials/functiongemma
- Notebook: https://colab.research.google.com/github/unslothai/notebooks/blob/main/nb/FunctionGemma_(270M).ipynb

### P3: GRPO Reinforcement Learning for Tool Accuracy

**Rationale:** After SFT, GRPO can further optimize tool-calling behavior using custom reward functions. Unsloth supports GRPO with reward decomposition: correct tool selection (+3/-3), valid JSON args (+2/-2), no hallucinated tools (+1/-1). This is the most powerful approach but requires the most infrastructure.

**Prerequisites:** SFT-tuned model (P2), reward function implementation (FastAPI server), 500+ evaluation scenarios, 12+ hours training time.

**Effort:** 3-5 days.

**References:**
- https://unsloth.ai/docs/get-started/reinforcement-learning-rl-guide
- https://unsloth.ai/blog/rl-environments

### P3: Continued Pre-Training on Codebase

**Rationale:** CPT on your tool definitions, system prompts, and codebase documentation could give the model deeper understanding of your specific tool system before SFT. Unsloth supports CPT with embedding offloading and decoupled learning rates.

**Prerequisites:** Curated corpus of tool definitions, system prompt templates, tool usage documentation. Recommend 100K+ tokens.

**Effort:** 1-2 days corpus creation, 4-8 hours training.

**References:**
- https://unsloth.ai/docs/basics/continued-pretraining

---

## Files Changed

| File | Change |
|------|--------|
| `server/src/config/modelPresets.ts` | KV cache upgrade (Q4_K_M, Q6_K presets), context size adjustments, new sampling param fields + values on all presets |
| `server/src/services/llmService.ts` | Add `top_k`, `presence_penalty` to `ChatCompletionRequest`; add `topK`, `presencePenalty` to `ChatCompletionOptions`; wire into body construction |
| `server/src/services/orchestrationPrep.ts` | Add `topK`, `presencePenalty` to `SamplingParams`; implement preset-default merge |
| `server/src/routes/chat.ts` | Add `top_k`, `presence_penalty` to Zod validation schema |
| `server/src/routes/chat.test.ts` | Update test for new sampling params |
| `~/models/*.gguf` | Manual replacement with Unsloth versions (DONE) |

## Not Changed

- Remote presets (Synthetic) — sampling handled by remote API
- Frontend UI — no new controls, preset defaults applied automatically
- Tool system — no changes to tool definitions or routing
- Context trimming — already handles smaller context budgets

## Notes

- **Uncensored model template:** `Qwen3.5-9B-Uncensored-Q8_0.gguf` is from HauhauCS, not Unsloth. Its Jinja template status is unknown — verify separately whether it has the `is defined` vs `is mapping` fix.
- **Tool count is dynamic:** The P2 backlog refers to "tool definitions" generically. The actual tool count varies per request (8-16) based on keyword matching in `toolRouter.ts`.
- **Speculative decoding:** Q4_K_M and Q6_K presets still have `specType: "ngram-mod"` set, but it is already skipped when `nativeToolCalling: true` (line 271 of `modelPresets.ts`). No interaction with the context/KV changes.
