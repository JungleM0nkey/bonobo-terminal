# Root Cause Analysis: Intermittent llama-server Crashes

**Date:** 2026-03-16
**Status:** Confirmed — VRAM overflow is the primary root cause
**Severity:** Critical

## Executive Summary

The ik_llama.cpp server crashes intermittently because the configuration demands more VRAM than the GPU has. At idle, the model alone consumes 9.7 GB of 16 GB. As the KV cache grows with conversation length, VRAM usage climbs until CUDA malloc fails, crashing the process. Secondary issues (unclosed fetch connections, missing abort signals) compound the problem.

## Evidence

### GPU Memory (measured live, slot idle with 0 tokens cached)

| Component | Measured / Calculated |
|-----------|----------------------|
| GPU Total | 16,303 MiB (16 GB) |
| llama-server at idle | 9,956 MiB (9.7 GB) |
| Other GPU users | ~4,100 MiB |
| **Free VRAM** | **1,788 MiB (1.7 GB)** |
| KV cache at full context (65536 tokens, Q8_0) | **~14 GB** |

### The Math

```
Model weights (Q8_0, 9B params):     ~8.4 GB
KV cache at full 65K context (Q8_0): ~14.0 GB
CUDA overhead:                        ~0.5 GB
                                     --------
Total needed at full context:         ~22.9 GB
GPU available:                         16.0 GB
DEFICIT:                               -6.9 GB
```

The KV cache grows linearly with token count. With 1.7 GB free, the server survives approximately **~7,900 more tokens** before CUDA OOM:
- 1,788 MiB / (14,000 MiB / 65,536 tokens) = ~8,360 tokens

After ~8k tokens of conversation + thinking, the server crashes.

## Root Causes (Priority Order)

### 1. CRITICAL: KV Cache Exceeds Available VRAM

**Config:** `-c 65536 --cache-type-k q8_0 --cache-type-v q8_0`

65K context with Q8_0 KV precision on a 16 GB GPU cannot fit alongside the 9B Q8_0 model. The crash timing depends on how quickly the context fills — short conversations survive, multi-round tool-calling sessions fill it fast.

### 2. HIGH: Unlimited Reasoning Budget

**Config:** `--reasoning-budget -1`

The model generates unlimited "thinking" tokens before each response. A single reasoning chain can produce 10k-40k hidden tokens, rapidly filling the KV cache. Combined with issue #1, a single complex question can consume all remaining VRAM.

### 3. HIGH: No Context Shift

**Config:** `--no-context-shift`

When the KV cache fills, old tokens cannot be evicted. The server has no way to free memory — the only outcome is OOM. With context shift enabled, old tokens are discarded to make room for new ones.

### 4. HIGH: Fetch Connections Not Aborted on Stream Failure

**Files:** `chatOrchestrator.ts:542-784`

When a request times out or the user disconnects, the HTTP fetch to llama-server is never explicitly aborted. The response stream continues consuming from llama-server, wasting GPU compute and holding KV cache entries. This accelerates VRAM exhaustion.

Key issues:
- `Promise.race([reader.read(), timeout])` — timeout fires but fetch stays open
- `streamClosed` detection doesn't abort the underlying fetch
- No `AbortController` wrapping the stream consumption loop

### 5. MEDIUM: Thread Count Too Low

**Config:** `-t 2` (CPU has 16 threads)

Only 2 threads for CPU-side work (attention computation, KV management). Slower inference means each request holds VRAM longer, increasing the window for memory pressure buildup.

### 6. MEDIUM: No Model-Level Request Mutex

**File:** `chat.ts:18-33`

The request lock is per-conversation, not per-model. Two conversations on the same local preset can send simultaneous requests. With `-np 1`, the second request queues inside llama-server, but both hold memory resources.

### 7. MEDIUM: Stall Detection Doesn't Account for Tool Execution

**File:** `llamaManager.ts:800-824`

The health check considers the server "stalled" if no SSE chunk arrives for 30s. But tool execution (file reads, web scrapes) can take 30s+. This triggers false restart detection, killing the server mid-conversation.

## Recommended Fixes

### Immediate — Fix the VRAM overflow

**Option A (safest):** Reduce context to 32K + Q4_0 KV cache
```
-c 32768 --cache-type-k q4_0 --cache-type-v q4_0
KV at max: ~3.5 GB
Total: ~12.4 GB (3.6 GB margin)
```

**Option B (balanced):** Reduce context to 32K, keep Q8_0 KV
```
-c 32768 --cache-type-k q8_0 --cache-type-v q8_0
KV at max: ~7.0 GB
Total: ~15.9 GB (0.4 GB margin — tight but workable)
```

**Option C (maximum context):** Keep 65K, use Q4_0 KV
```
-c 65536 --cache-type-k q4_0 --cache-type-v q4_0
KV at max: ~7.0 GB
Total: ~15.9 GB (tight)
```

### Short-term — Prevent runaway token generation

1. **Cap reasoning budget:** `--reasoning-budget 8192` (prevents 40k thinking loops)
2. **Enable context shift:** Remove `--no-context-shift` (allows old tokens to be evicted)
3. **Increase threads:** `-t 8` (faster inference = less VRAM hold time)

### Medium-term — Fix connection cleanup

1. **Add AbortController** to the stream consumption loop in chatOrchestrator
2. **Abort fetch on user disconnect** (when `streamClosed` is detected)
3. **Abort fetch on stall timeout** (when `Promise.race` rejects)

### Long-term — Architectural improvements

1. **Model-level mutex** to prevent concurrent requests to single-slot server
2. **Heartbeat during tool execution** to prevent false stall detection
3. **VRAM monitoring** in health check — restart before OOM instead of after crash
