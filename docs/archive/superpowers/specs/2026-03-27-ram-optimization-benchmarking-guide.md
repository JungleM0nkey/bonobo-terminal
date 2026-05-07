# RAM Optimization & Benchmarking Guide

> **Date:** 2026-03-27
> **Status:** Implemented, pending benchmarks
> **Build:** ik_llama.cpp 4364 (93ae47e1)
> **Hardware:** 90GB RAM, RTX 5070 Ti 16GB, WD_BLACK SN850X NVMe

## Summary

Research and implementation of techniques to leverage 90GB of local RAM for improving local LLM inference performance. Five optimizations were implemented in `server/src/config/modelPresets.ts`, with a rebuilt ik_llama.cpp binary enabling additional capabilities.

## Changes Implemented

### 1. Host-Memory Prompt Caching (`--cache-ram 16384`)

**What:** Allocates 16GB of system RAM for caching pre-computed KV states. When a new request shares a prefix with a cached one, it loads from RAM instead of recomputing on GPU.

**Why:** bonobo-terminal sends a large system prompt + tool definitions (8-12K tokens) on every request. Without caching, this prefix is reprocessed every round in a multi-round tool loop.

**Expected impact:**
- TTFT reduction: ~93% for cached prefixes (community benchmark: 4.2s -> 0.3s)
- Token gen speed: ~6% improvement
- RAM cost: 16GB from ~67GB available

**CLI flag:** `--cache-ram 16384`
**Config field:** `ModelPreset.cacheRam`
**Tuning params:**
- `--cache-ram-similarity` (default 0.50) - prefix match threshold to trigger cache
- `--cache-ram-n-min` (default 0) - minimum cached tokens to trigger

**Benchmark plan:**
```bash
# Measure TTFT with and without cache-ram on a multi-round tool session
# Control: --cache-ram 0
# Test: --cache-ram 16384
# Metric: Time-to-first-token on rounds 2-10 of a tool-using conversation
```

### 2. Tuned Ngram-Mod Speculative Decoding

**What:** Increased ngram-mod speculation parameters from conservative defaults to Unsloth-recommended values for structured/code output.

**Changes:**
| Parameter | Before | After | Rationale |
|-----------|--------|-------|-----------|
| `--spec-ngram-size-n` | 12 (default) | 24 | Larger lookup window improves draft match quality |
| `--draft-min` | not set | 48 | Minimum draft tokens before speculation kicks in |
| `--draft` (max) | 24 | 64 | More tokens drafted per speculation attempt |

**Expected impact:** ~1.5-2x throughput for structured output (tool calls, JSON, code). The ngram-mod hash pool is ~16MB and shared across all server slots.

**Config fields:** `ModelPreset.specNgramSizeN`, `ModelPreset.draftMin`, `ModelPreset.draftMax`

**Benchmark plan:**
```bash
# Measure tokens/sec with old vs new ngram-mod settings
# Control: --spec-ngram-size-n 12 --draft 24
# Test: --spec-ngram-size-n 24 --draft-min 48 --draft 64
# Metric: Generation tokens/sec, draft acceptance rate
# Use: structured agent output (tool calls, code generation, JSON)
```

**Known risk:** [llama.cpp #19232](https://github.com/ggml-org/llama.cpp/issues/19232) reports occasional token generation hangs with ngram-mod on multi-GPU setups with 570+ token outputs. Single-GPU should be unaffected.

### 3. q4_0 KV Cache on MoE Presets

**What:** MoE presets use `q4_0` KV cache quantization (halves KV VRAM vs `q8_0`), freeing VRAM for model weights.

**Dependency:** Requires `GGML_IQK_FA_ALL_QUANTS=ON` build flag (enabled in build 4364+). Without this flag, only F16/Q8_0/Q6_0 are safe with flash attention.

**Config fields:** `ModelPreset.cacheTypeK`, `ModelPreset.cacheTypeV`

**Benchmark plan:**
```bash
# Compare output quality: q4_0 KV vs q8_0 KV on MoE models
# Metric: Perplexity, tool call success rate, reasoning quality
# The D=256 FA bug fix (#1452) in build 4364 is critical for this to work correctly
```

### 4. New Qwen3.5-35B-A3B Q4_K_M Preset with `--cpu-moe`

**What:** New preset for the existing 21GB Q4_K_M MoE model using `--cpu-moe` to keep expert FFN weights in CPU RAM while attention/routing stays on GPU.

**Why `--cpu-moe` over layer splitting:** MoE models only activate 3B of 35B parameters per token. Expert weights are sparsely accessed, making CPU fine for FFN math while the hot path (attention) stays on GPU. Layer splitting puts entire layers (attention + FFN) on CPU, which is worse.

**Config:**
```
gpuLayers: 999    # all layers "on GPU" for attention/routing
cpuMoe: true      # expert FFN weights offloaded to CPU RAM
cacheTypeK: q4_0  # halved KV VRAM
cacheTypeV: q4_0
contextSize: 32768
```

**Benchmark plan:**
```bash
# Compare Q4_K_M MoE preset variants:
# A: gpuLayers=40, no cpu-moe (crude layer split)
# B: gpuLayers=999, --cpu-moe (expert offload)
# C: --fit (auto-fit, new in build 4364)
# Metrics: tokens/sec generation, prompt processing speed, VRAM usage
```

### 5. `--fit` Auto-Offload (New in Build 4364)

**What:** New `--fit` flag that automatically determines optimal tensor placement based on available VRAM. Probes GPU memory and makes per-tensor offloading decisions.

**Status:** Available but NOT yet added to presets. Could replace manual `gpuLayers` + `cpuMoe` configuration entirely.

**Config field:** Not yet implemented. Would need `autoFit?: boolean` in `ModelPreset`.

**Benchmark plan:**
```bash
# Compare --fit vs manual configuration on all models:
# Dense 9B: --fit vs gpuLayers=40
# MoE Q3_K_S: --fit vs gpuLayers=999
# MoE Q4_K_M: --fit vs gpuLayers=999+--cpu-moe
# Metrics: startup VRAM allocation, tokens/sec, stability over long sessions
```

## ik_llama.cpp Build 4364 Changelog Impact

### Fixes That Affect Our Configuration

| Commit | Fix | Impact on Us |
|--------|-----|-------------|
| `cdf9142a` | **fix grammar stack empty error for qwen3.5** | May fix the native tool calling SIGABRT crash. Our `nativeToolCalling: false` workaround may be removable. |
| `78977c0c` | **Fix jinja** | More reliable chat template rendering for all presets. |
| `77f8060c` | **fix FA vec kernels for D=256 quantized KV cache** | Critical for our MoE presets — Qwen3.5-35B-A3B has D=256 heads. Prevents corrupted attention with q4_0 KV. |
| `dd75fd05` | **Fix KV cache for split mode graph with layers left on CPU** | Stabilizes our Q8_65K presets (28/40 layers on GPU) and MoE presets. |
| `86f4f516` | **Auto-fit offloaded tensors for MoE models** | New `--fit` flag — smarter alternative to our manual `gpuLayers`/`cpuMoe`. |
| `b6bac1ae` | **Auto-fit for dense models** | `--fit` works for 9B dense models too. |
| `9b7db9bc` | **Better --n-cpu-moe** | Improved memory accounting for our `--cpu-moe` flag. |
| `f6ca2fa8` | **Qwen-3.5/Next tweaks** | Performance improvements for Qwen3.5 delta-net/SSM layers. |
| `1a7aa3e7` | **Fix integer overflow in flash attention** | Stability fix for large context (65K+). |
| Multiple | **AVX-VNNI 256-bit optimizations** | Faster CPU-offloaded layer processing. |

### Native Tool Calling Re-evaluation

The grammar crash fix (`cdf9142a`) potentially enables native tool calling again. This creates a strategic choice:

**Option A: XML tools + ngram-mod speculation (current)**
- Pros: ~1.5-2x throughput from speculation, proven stable
- Cons: XML parsing overhead, occasional parse failures

**Option B: Native tool calling + no speculation**
- Pros: Grammar-constrained JSON (more reliable tool calls), no XML parsing
- Cons: Loses ngram-mod (~1.5-2x throughput), spec-decoding incompatible with native tools

**Benchmark plan:**
```bash
# Compare tool calling modes (native is now the default):
# A: nativeToolCalling=true (DEFAULT — grammar-constrained JSON, no spec-decode)
# B: FORCE_XML_TOOLS=1 in .env (XML injection + ngram-mod speculation)
# Metrics: tool call success rate, tokens/sec, TTFT, end-to-end task completion time
# Test with: multi-round agentic tasks using exec_command, read_file, web_scrape
```

## Build Configuration

```bash
# ik_llama.cpp build 4364 (2026-03-27)
cmake -B build \
  -DCMAKE_BUILD_TYPE=Release \
  -DGGML_CUDA=ON \
  -DCMAKE_CUDA_ARCHITECTURES="120a-real" \
  -DGGML_NATIVE=ON \
  -DGGML_IQK_FA_ALL_QUANTS=ON \
  -DGGML_CUDA_FA_ALL_QUANTS=ON

cmake --build build --config Release -j$(nproc) -- llama-server
```

**Key build flags:**
- `GGML_IQK_FA_ALL_QUANTS=ON` — Enables q4_0/q4_1/IQ4_NL KV cache with CPU flash attention
- `GGML_CUDA_FA_ALL_QUANTS=ON` — Same for CUDA flash attention kernels
- `CMAKE_CUDA_ARCHITECTURES=120a-real` — Blackwell (RTX 5070 Ti)
- Binary: `~/ik_llama.cpp/build/bin/llama-server`

## Current Preset CLI Args (Reference)

### Dense 9B (all Q4/Q6/Q8 presets) — native tool calling, no spec-decode
```
-c {ctx} -fa on --jinja --reasoning-format deepseek
--cache-type-k q8_0 --cache-type-v q8_0
-np 1
--cache-ram 16384
-t 8 --reasoning-budget 8192
-ngl {gpuLayers}
-cuda fusion=0
# Note: --spec-type ngram-mod is auto-skipped because nativeToolCalling=true
# Set FORCE_XML_TOOLS=1 to re-enable XML tools + ngram-mod speculation
```

### MoE Q3_K_S (15GB, fits fully on GPU)
```
-c 32768 -fa on --jinja --reasoning-format deepseek
--cache-type-k q4_0 --cache-type-v q4_0
-np 1
--cache-ram 16384
-t 8 --reasoning-budget 4096
-ngl 999
-cuda fusion=0
```

### MoE Q4_K_M (21GB, expert offload to CPU)
```
-c 32768 -fa on --jinja --reasoning-format deepseek
--cache-type-k q4_0 --cache-type-v q4_0
-np 1
--cache-ram 16384 --cpu-moe
-t 8 --reasoning-budget 4096
-ngl 999
-cuda fusion=0
```

## Benchmarking Checklist

When ready to benchmark, run these comparisons:

- [ ] **TTFT benchmark:** `--cache-ram 0` vs `--cache-ram 16384` on multi-round tool sessions
- [ ] **Ngram-mod tuning:** Old defaults (n=12, draft=24) vs new (n=24, min=48, max=64)
- [ ] **KV cache quality:** q4_0 vs q8_0 KV on MoE models — perplexity + tool success rate
- [ ] **MoE offloading:** `gpuLayers=40` vs `--cpu-moe` vs `--fit` on Q4_K_M
- [ ] **Native tools:** XML+ngram-mod vs native+no-speculation — tool reliability + speed
- [ ] **`--fit` evaluation:** Auto vs manual offloading on all model sizes
- [ ] **End-to-end:** Full agentic task (multi-tool, multi-round) — wall clock time comparison

## Files Modified

| File | Changes |
|------|---------|
| `server/src/config/modelPresets.ts` | Added `specNgramSizeN`, `draftMin`, `cacheRam`, `cpuMoe` to interface. Updated BASE_LOCAL defaults. New Q4_K_M MoE preset. Updated `presetToArgs()` and `generateRouterPresetIni()`. |
| `server/src/config/modelPresets.test.ts` | Added tests for new fields, Q4_K_M preset, --cpu-moe emission. 42 tests, 257 assertions. |

## References

- [llama.cpp prompt caching tutorial](https://github.com/ggml-org/llama.cpp/discussions/20574)
- [llama.cpp speculative.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/speculative.md)
- [Unsloth ngram-mod 2x speed guide](https://huggingface.co/unsloth/GLM-4.7-Flash-GGUF/discussions/20)
- [ik_llama.cpp #1142 — KV cache quant build flag](https://github.com/ikawrakow/ik_llama.cpp/issues/1142)
- [ik_llama.cpp #1490 — Qwen3.5 grammar crash fix](https://github.com/ikawrakow/ik_llama.cpp/pull/1490)
- [DocShotgun MoE offload guide](https://gist.github.com/DocShotgun/a02a4c0c0a57e43ff4f038b46ca66ae0)
- [willbnu/Qwen-3.5-16G-Vram-Local](https://github.com/willbnu/Qwen-3.5-16G-Vram-Local) — Reference repo for 16GB VRAM
- [Unsloth Qwen3.5 local guide](https://unsloth.ai/docs/models/qwen3.5)
