# LLM Features Implementation

**Date**: 2026-03-10
**Scope**: Four high-priority features from the llama.cpp integration gap analysis, plus two rounds of code review fixes.

---

## Table of Contents

1. [Overview](#overview)
2. [Feature 1: Reasoning Budget](#feature-1-reasoning-budget)
3. [Feature 2: Sampling Parameters](#feature-2-sampling-parameters)
4. [Feature 3: Native Tool Calling (Auto-Parser)](#feature-3-native-tool-calling-auto-parser)
5. [Feature 4: Router Mode (Multi-Model)](#feature-4-router-mode-multi-model)
6. [Code Quality Fixes](#code-quality-fixes)
7. [Files Modified](#files-modified)
8. [Configuration Reference](#configuration-reference)
9. [Architecture Decisions](#architecture-decisions)
10. [Known Limitations](#known-limitations)

---

## Overview

These changes integrate four high-priority llama.cpp capabilities into the Bonobo Terminal backend, following the gap analysis in `llama-cpp-integration-gap-report.md`. All features are backend-only; frontend UI for sampling controls and preset metadata display is deferred.

### Summary

| Feature | What it does | Key flag |
|---------|-------------|----------|
| Reasoning budget | Caps thinking tokens per turn | `--reasoning-budget` |
| Sampling params | Per-request temperature, top_p, min_p, repeat_penalty, seed | API body fields |
| Native tool calling | Tools passed via OpenAI API instead of XML in system prompt | `--jinja` + `/props` check |
| Router mode | Multi-model server, model swap without restart | `LLAMA_ROUTER_MODE=1` |

---

## Feature 1: Reasoning Budget

### Problem

Qwen3.5 supports chain-of-thought "thinking" via `--reasoning-format deepseek`, but without a budget cap the model can spend thousands of tokens reasoning before producing output, wasting context and time.

### Solution

Added `--reasoning-budget` flag support to model presets. The flag controls the maximum number of reasoning tokens the model can emit per turn.

### Configuration

The `thinkingBudget` field on `ModelPreset` maps to the `--reasoning-budget` CLI flag:

| Value | Behavior |
|-------|----------|
| `-1` | Unlimited reasoning (default) |
| `0` | Disable reasoning entirely |

Currently all presets use `-1` (unlimited). To restrict or disable:

```typescript
// In modelPresets.ts
thinkingBudget: 0,  // disable thinking for speed
```

### Files Changed

- `src/config/modelPresets.ts` — Added `thinkingBudget` field to `ModelPreset`, all presets set to `-1`
- `src/config/modelPresets.ts` — `presetToArgs()` emits `--reasoning-budget <value>`
- `src/config/modelPresets.ts` — `generateRouterPresetIni()` emits `reasoning-budget = <value>`

### Note

The llama-server flag is `--reasoning-budget`, **not** `--thinking-budget`. The internal field is named `thinkingBudget` for readability but the CLI/INI output uses the correct flag name.

---

## Feature 2: Sampling Parameters

### Problem

Previously, only `temperature` was configurable per request. Other sampling parameters (`top_p`, `min_p`, `repeat_penalty`, `seed`) were hardcoded or unavailable.

### Solution

Added optional sampling parameters to both chat API routes (`POST /api/chat` and `POST /api/chat/upload`). Parameters are passed through to llama-server in the request body. When omitted, llama-server uses its own defaults.

### API

**JSON route** (`POST /api/chat`):

```json
{
  "message": "Hello",
  "conversationId": "abc123",
  "temperature": 0.5,
  "top_p": 0.9,
  "min_p": 0.05,
  "repeat_penalty": 1.1,
  "seed": 42
}
```

**Upload route** (`POST /api/chat/upload`): Same parameters as FormData fields.

### Validation

| Parameter | Type | Range | Default |
|-----------|------|-------|---------|
| `temperature` | float | 0–2 | 0.7 |
| `top_p` | float | 0–1 | (server default) |
| `min_p` | float | 0–1 | (server default) |
| `repeat_penalty` | float | 0–3 | (server default) |
| `seed` | integer | any int | (random) |

- JSON route validates via Zod schema (rejects invalid types and out-of-range values)
- Upload route validates via `clamp()` + `Number.isFinite()` (clamps to range, rejects NaN/Infinity)
- Parameters are only included in the llama-server request body when explicitly set (`!= null`)

### Files Changed

- `src/routes/chat.ts` — Zod schema extended, sampling params destructured and passed through
- `src/services/llmService.ts` — `ChatCompletionOptions` and `ChatCompletionRequest` extended with sampling fields
- Both `streamChatCompletion()` and `chatCompletion()` conditionally include sampling params

---

## Feature 3: Native Tool Calling (Auto-Parser)

### Problem

Tool definitions were injected into the system prompt as XML (`<tools>...</tools>`) and parsed back from the model's output using `StreamInterceptor`. This works but:
- Wastes tokens on tool format instructions in every prompt
- Relies on fragile XML parsing of model output
- Doesn't leverage llama-server's built-in auto-parser

### Solution

When the model supports native tool calling (detected at runtime), tools are passed via the OpenAI `tools` API parameter instead of being injected into the system prompt. The auto-parser in llama-server (activated by `--jinja`) handles format detection and conversion.

### How It Works

1. **Preset flag**: `nativeToolCalling: true` on the model preset indicates the model *should* support native tools
2. **Runtime check**: `llamaManager.supportsNativeTools()` queries `GET /props` and checks for `chat_template_tool_use` in the response
3. **Both must be true**: The preset flag AND the runtime check must pass before native mode activates
4. **Fallback**: If either check fails, the system falls back to XML injection mode

### Detection Flow

```
Request arrives
  → getActivePreset().nativeToolCalling?
    → No: use XML mode
    → Yes: llamaManager.supportsNativeTools()
      → Queries GET /props (2s timeout, cached until restart)
      → Checks for chat_template_tool_use field
      → Returns true/false
        → true: native mode (tools in API body, guidelines-only system prompt)
        → false: XML mode (tools in system prompt, full format instructions)
```

### System Prompt Impact

- **Native mode**: System prompt includes only `## Guidelines` (no `<tools>` block, no XML format instructions)
- **XML mode**: System prompt includes full `<tools>` definitions + XML format instructions + `## Guidelines`

### Concurrency Safety

`supportsNativeTools()` uses promise deduplication to prevent multiple concurrent requests from all hitting `/props` in parallel. All callers await the same promise; the result is cached in `_supportsNativeTools` until the next restart/swap.

### Files Changed

- `src/services/llamaManager.ts` — Added `supportsNativeTools()` with promise dedup and cache
- `src/services/systemPrompt.ts` — Conditional tool block (native vs XML), extracted `TOOL_GUIDELINES` constant
- `src/services/llmService.ts` — Both `streamChatCompletion()` and `chatCompletion()` conditionally pass `body.tools`
- `src/routes/chat.ts` — `useNativeToolCalling()` helper, passed to `buildSystemPrompt()` and `streamChatCompletion()`

### StreamInterceptor Compatibility

`StreamInterceptor` already handles both modes:
- **Native**: Reads `delta.tool_calls` from structured SSE chunks
- **XML**: Parses `<tool_call>` tags from content stream

No changes were needed to `streamInterceptor.ts`.

---

## Feature 4: Router Mode (Multi-Model)

### Problem

Swapping models required stopping the llama-server process, reconfiguring, and restarting — taking 10–30 seconds and dropping all connections.

### Solution

Router mode launches llama-server with `--models-preset <ini>` and `--models-max N`, enabling multi-model management. Model swaps become API calls (`POST /models/load`) instead of process restarts.

### Enabling Router Mode

Set the environment variable:

```bash
LLAMA_ROUTER_MODE=1
```

Or in `.env`:

```
LLAMA_ROUTER_MODE=1
```

### How It Works

1. **Startup**: `llamaManager.start()` generates an INI preset file at `.cache/router-presets.ini` from all `MODEL_PRESETS`, then launches with `--models-preset <path> --models-max 2`
2. **Swap**: `llamaManager.swap(presetId)` sends `POST /models/load { model: presetId }` to the running server
3. **Fallback**: If the server isn't running (`status !== "running"`), swap falls through to single-model stop/restart behavior

### INI Preset Format

Generated by `generateRouterPresetIni()`:

```ini
version = 1

[qwen3.5-9b-q4km]
model = /home/user/models/Qwen3.5-9B-Q4_K_M.gguf
ctx-size = 131072
flash-attn = 1
jinja = 1
reasoning-format = deepseek
no-context-shift = 1
cache-type-k = q4_0
cache-type-v = q4_0
parallel = 1
spec-type = ngram-mod
draft = 24
threads = 2
reasoning-budget = -1
n-gpu-layers = 999

[qwen3.5-9b-q8]
model = /home/user/models/Qwen3.5-9B-Q8_0.gguf
...
load-on-startup = 1
```

### GPU/CPU Hybrid

The `gpuLayers` preset field controls GPU offloading:

| Value | Behavior |
|-------|----------|
| `999` | All layers on GPU (default) |
| `0` | CPU only |
| `20` | First 20 layers on GPU, rest on CPU RAM |

In router mode, each model can have different `gpuLayers` values, enabling mixed GPU/CPU configurations.

### Config Rollback Safety

Router mode `swap()` only updates `config.activePresetId`, `config.model`, and native-tool caches **after** the server confirms successful load. If the `POST /models/load` request fails (network error, timeout, server rejection), config state remains unchanged.

### Files Changed

- `src/config/modelPresets.ts` — Added `gpuLayers` field, `generateRouterPresetIni()`, `routerModeArgs()`
- `src/services/llamaManager.ts` — `routerMode` in config, INI generation in `start()`, API-based swap in `swap()`
- `.env.example` — Documented `LLAMA_ROUTER_MODE`

---

## Code Quality Fixes

Two rounds of code review identified and fixed the following issues:

### Round 1 (Initial Review)

| # | Severity | Fix |
|---|----------|-----|
| 1 | Critical | Reset `_supportsNativeTools` cache in `probe()` when external server detected |
| 2 | Critical | Add native tool calling support to `chatCompletion()` (non-streaming) |
| 3 | High | Add `[DONE]` sentinel in `/chat/upload` on `!response.body` error path |
| 4 | High | Fix INI key names: `c` → `ctx-size`, `np` → `parallel` |
| 5 | High | Add `clamp()` validation for upload route sampling params |
| 6 | Medium | Normalize INI booleans to `= 1` (was `= true` for some keys) |

### Round 2 (Deep Review)

| # | Severity | Fix |
|---|----------|-----|
| 1 | Critical | `--thinking-budget` → `--reasoning-budget` (wrong flag name) |
| 2 | Critical | `thinkingBudget: 1024` → `-1` (unsupported value) |
| 3 | Critical | `[DONE]` always sent now, even when LLM omits usage chunk |
| 4 | Critical | Router `swap()` config mutations moved after try/catch (no corruption on failure) |
| 5 | High | Upload route history now Zod-validated (role injection blocked) |
| 6 | High | `supportsNativeTools()` uses promise deduplication (no concurrent `/props` fetches) |
| 7 | High | `probe()` clears stale `_error` and resets `_nativeToolsCheck` |
| 8 | High | `chatCompletion()` now passes `grammar` option (mirrors streaming path) |
| 9 | Medium | INI booleans consistent (`= 1` everywhere) |
| 10 | Medium | Truthiness checks → `!= null` for `parallelSlots`, `draftMax`, `threads` |
| 11 | Medium | `clamp()` uses `Number.isFinite()` (rejects NaN and Infinity) |
| 12 | Low | Guidelines block extracted to `TOOL_GUIDELINES` constant (no duplication) |

---

## Files Modified

| File | Changes |
|------|---------|
| `src/config/modelPresets.ts` | `ModelPreset` interface extended, `presetToArgs()` updated, added `generateRouterPresetIni()`, `routerModeArgs()` |
| `src/services/llamaManager.ts` | `LlamaConfig` extended with `routerMode`, added `supportsNativeTools()` with promise dedup, router mode `start()`/`swap()`, config rollback safety |
| `src/services/llmService.ts` | `ChatCompletionOptions`/`ChatCompletionRequest` extended with sampling + native tools, both completion functions updated |
| `src/services/systemPrompt.ts` | Conditional tool injection, `TOOL_GUIDELINES` constant extracted |
| `src/routes/chat.ts` | Sampling params in Zod schema, `useNativeToolCalling()` helper, upload route validation hardened, `[DONE]` lifecycle fixed |
| `.env.example` | Documented `LLAMA_ROUTER_MODE` |

---

## Configuration Reference

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `LLM_BASE_URL` | `http://localhost:8080` | llama-server endpoint |
| `LLAMA_BINARY` | `~/ik_llama.cpp/build/bin/llama-server` | Path to llama-server binary |
| `LLAMA_MODEL` | Preset default | Path to GGUF model file |
| `LLAMA_EXTRA_ARGS` | (none) | Override all preset args with raw CLI flags |
| `LLAMA_ROUTER_MODE` | (disabled) | Set to `1` or `true` to enable multi-model router mode |

### Precedence

1. `LLAMA_EXTRA_ARGS` set → uses raw args, ignores presets, disables router mode
2. `LLAMA_EXTRA_ARGS` not set → uses default preset (`qwen3.5-9b-q8`), respects `LLAMA_ROUTER_MODE`

### Model Preset Fields

| Field | Type | CLI Flag | INI Key | Description |
|-------|------|----------|---------|-------------|
| `contextSize` | number | `-c` | `ctx-size` | Context window size |
| `flashAttention` | boolean | `-fa on` | `flash-attn` | Enable flash attention |
| `jinja` | boolean | `--jinja` | `jinja` | Enable Jinja template engine |
| `reasoningFormat` | string | `--reasoning-format` | `reasoning-format` | Thinking format (`deepseek`) |
| `noContextShift` | boolean | `--no-context-shift` | `no-context-shift` | Disable context shifting |
| `cacheTypeK` | string | `--cache-type-k` | `cache-type-k` | KV cache quantization for keys |
| `cacheTypeV` | string | `--cache-type-v` | `cache-type-v` | KV cache quantization for values |
| `parallelSlots` | number | `-np` | `parallel` | Number of parallel slots |
| `specType` | string | `--spec-type` | `spec-type` | Speculative decoding type |
| `draftMax` | number | `--draft` | `draft` | Max draft tokens for speculation |
| `threads` | number | `-t` | `threads` | CPU threads |
| `thinkingBudget` | number | `--reasoning-budget` | `reasoning-budget` | Reasoning token cap (-1=unlimited, 0=disabled) |
| `gpuLayers` | number | `-ngl` | `n-gpu-layers` | Layers offloaded to GPU (999=all) |
| `nativeToolCalling` | boolean | (runtime) | (runtime) | Use native tool calling when model supports it |

---

## Architecture Decisions

### Why runtime detection for native tool calling?

The preset flag `nativeToolCalling: true` is necessary but not sufficient. The model file must actually contain a tool-use chat template variant. Rather than maintaining a static whitelist, we query `/props` at runtime and cache the result. This adapts automatically to any model without code changes.

### Why XML fallback?

Not all GGUF models include tool-use chat templates. The XML injection path (`<tool_call>` in system prompt, parsed by `StreamInterceptor`) remains as a universal fallback that works with any instruction-following model.

### Why move config mutations after try/catch in router swap?

If the `POST /models/load` request fails (timeout, DNS error, server error), the config must not reflect a model that was never loaded. By placing mutations after the try/catch (which re-throws), we guarantee config consistency: either the load succeeded and config is updated, or it failed and config is unchanged.

### Why promise deduplication in supportsNativeTools?

Multiple concurrent chat requests arriving simultaneously would all independently query `/props`. Promise deduplication ensures only one network call is made; all concurrent callers await the same result.

### Why `-1` for thinkingBudget default?

The `--reasoning-budget` flag in llama-server accepts `-1` (unlimited) and `0` (disabled). Arbitrary positive integers like `1024` are not reliably supported across all llama-server builds. Using `-1` provides maximum flexibility while remaining compatible.

### Why CPU-only for Qwen3.5-35B-A3B?

The RTX 5070 Ti has 16GB VRAM. The 35B Q4_K_M model weighs 20.5 GiB — it physically cannot fit on the GPU. Even when the 9B model is unloaded, the 35B exceeds VRAM. CPU-only with `gpuLayers: 0` runs at 18 t/s generation speed thanks to the MoE architecture (only 3B params active per token). The 9B model stays GPU-resident for fast responses while the 35B handles complex reasoning on CPU with 92GB system RAM.

---

## Known Limitations

1. **Frontend UI deferred**: Sampling parameter controls, preset metadata display, and thinking budget visualization are not yet in the frontend
2. **Router mode not exposed in UI**: Must be enabled via `LLAMA_ROUTER_MODE` env var; no toggle in settings
3. **No per-request reasoning budget**: The budget is set at the server level via preset, not per-request
4. **Model paths with special characters**: INI generation does not quote model paths; paths containing `#` would be truncated by INI comment parsing
5. **No concurrent swap mutex**: Two simultaneous model swap requests in router mode could race; low risk for single-user deployments
6. **`chatCompletion()` is currently unused**: The non-streaming path exists for future tool follow-ups but is not called by any route

---

## Related Documentation

- **[BTC Trading Analysis Guide](./local-llm-btc-trading-guide-v2.md)** — Extending Bonobo Terminal for BTC trading analysis using the existing stack
- **[Session Log: 2026-03-11](./session-2026-03-11-btc-guide-uncensored-model.md)** — BTC guide rewrite + uncensored model setup
