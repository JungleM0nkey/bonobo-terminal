# Audit: Model Switching & Llama Server Instance Management

**Date**: 2026-03-13
**Scope**: Full lifecycle audit — app startup, model switching (UI), llama-server process management, and chat request handling during transitions.

---

## Executive Summary

The model switching and llama server management system has a solid foundation (operation lock, port guard, health checks, SSE status stream), but several gaps create race conditions and zombie/frozen server scenarios. The most critical issues are:

1. **No readiness gate on chat requests** — users can send messages while llama is starting/stopping/swapping
2. **Swap route has no timeout** — a frozen llama-server blocks the operation lock forever
3. **Health check stops on first failure** — no auto-recovery, requires manual restart
4. **Frontend doesn't block input during swaps** — just shows "Swapping model..." but lets users type and send
5. **No process watchdog** — if llama-server freezes (not exits), nothing detects or recovers from it

---

## 1. App Startup Flow

### What happens

```
index.ts:52 → llamaManager.probe().catch(() => {})
```

On server boot, `probe()` sends a single `/health` request to `LLM_BASE_URL`:
- If it responds OK → status becomes `"running"`, health check starts
- If it fails → status stays `"stopped"`, **no auto-start**

### Gaps

| Issue | Severity | Description |
|-------|----------|-------------|
| **No auto-start** | Medium | If llama-server isn't already running, the backend just stays in "stopped" state. User must manually click "Start" in the UI. There's no config option for auto-launching on boot. |
| **Probe runs once** | Low | If llama-server is still loading when the backend probes (e.g., loading a large model), probe fails and status stays "stopped" even though llama will become ready moments later. |
| **No PID tracking on probe** | Medium | `probe()` sets status to "running" but `this.proc` remains null. The health check monitors via port, but `pid` reports null in the UI. If the external process dies, `_stopInner()` falls through to `killByPort()` instead of direct process control. |

---

## 2. Model Switching (Swap Flow)

### Frontend flow

```
ModelPanel.tsx → handleSwap(presetId)
  → POST /api/llama/swap { presetId }
  → GET /api/llama/config (re-fetch after swap)
  → dispatch "ta:preset-changed" event
```

### Backend flow (single-model mode, which is the default)

```
llamaManager.swap(presetId)
  → withLock("swap(presetId)")
    → _stopInner()       // SIGTERM → wait 5s → SIGKILL
    → update config (model, extraArgs, activePresetId)
    → _startInner()      // ensurePortFree → Bun.spawn → startHealthCheck
```

### Gaps

| Issue | Severity | Description |
|-------|----------|-------------|
| **No swap timeout** | CRITICAL | `withLock()` chains promises. If `_stopInner()` or `_startInner()` hangs (e.g., llama-server ignores SIGTERM and hangs on GPU cleanup, or startup timeout takes the full 60s), the lock is held the entire time. ALL subsequent start/stop/swap/restart calls queue behind it indefinitely. This is the most likely cause of "frozen" behavior. |
| **Stop waits only 5s then SIGKILL** | Medium | `_stopInner()` sends SIGTERM, waits 5s, then SIGKILL(9). But it doesn't verify the process actually died after SIGKILL. If SIGKILL fails (zombie process), `this.proc` is set to null anyway and `_startInner()` proceeds, potentially fighting over the GPU. |
| **Port guard race with GPU memory** | High | After killing a stale process, `ensurePortFree()` waits up to 3s for the port to free. But NVIDIA GPU memory release can take 3-10s. If the port frees before GPU memory is released, the new llama-server spawns and competes for VRAM, causing OOM or crash. |
| **No status validation before spawn** | Medium | `_startInner()` checks `this._status !== "stopped" && this._status !== "error"` but doesn't verify that the port is actually free AND no process is using the GPU. It only checks port via HTTP health. |
| **Config updated before start confirmed** | Medium | In single-model mode swap, config (model, extraArgs, activePresetId) is updated between `_stopInner()` and `_startInner()`. If `_startInner()` fails, config reflects the new preset but the server isn't running. The UI shows the new preset as active with an error status. |
| **Frontend re-fetches config immediately** | Low | `handleSwap()` does `POST swap` then immediately `GET config`. The swap is async — by the time config is fetched, the server may still be in "starting" state. The SSE stream eventually corrects this, but there's a brief inconsistency. |
| **No UI blocking during swap** | Medium | `setSwapping(true)` only shows a "Swapping model..." indicator and disables the preset selector. But the chat input remains active. Users can send messages that will fail because llama is starting. |

---

## 3. Llama Server Process Management

### Health check behavior

```
checkHealth() runs every 2s:
  - If proc exited but check still running → error + stop check
  - If /health OK and status is "starting" → set "running"
  - If /health fails and status is "starting" → check 60s timeout
  - If /health fails and status is "running" → error + stop check
```

### Gaps

| Issue | Severity | Description |
|-------|----------|-------------|
| **Health check stops permanently on failure** | CRITICAL | When a running server fails a health check, status is set to "error" and `stopHealthCheck()` is called. **The health check never restarts.** If llama-server has a transient hiccup (e.g., garbage collection, KV cache compaction), the system declares it dead and stays in "error" state forever. No auto-retry, no auto-restart. |
| **No frozen process detection** | CRITICAL | The health check only detects "process exited" or "HTTP failed". If llama-server is alive but stuck (infinite loop, deadlock, hung on GPU op), it still responds to `/health` because the health endpoint is on a separate thread. But `/v1/chat/completions` hangs forever. The system shows "running" while the model is unusable. |
| **Single health check failure = dead** | High | One failed fetch (network glitch, DNS hiccup) immediately sets "error". There's no retry count or grace period. Should require 2-3 consecutive failures before declaring error. |
| **No request-level timeout feedback** | High | When `streamChatCompletion()` hangs (frozen llama), the SSE stream stays open indefinitely. The frontend shows "streaming" with no progress. There's no client-side or server-side timeout on the chat request to surface the issue. |
| **stdout/stderr pipe can fill** | Medium | `pipeOutput()` reads llama-server output line by line and logs it. If llama-server produces massive output (e.g., debug mode, KV cache dumps), the pipe fills and can cause backpressure that freezes the child process. |
| **No resource monitoring** | Low | No tracking of GPU memory, CPU usage, or response latency trends. A gradually degrading server (memory leak, swap thrashing) isn't detected until it fully fails. |

---

## 4. Chat Request Handling During Transitions

### Current behavior

```
POST /api/chat → prepareOrchestration()
  → getActivePreset() → resolve local or remote
  → streamChatCompletion() → HTTP to LLM_BASE_URL or remote
```

### Gaps

| Issue | Severity | Description |
|-------|----------|-------------|
| **No llama status check before request** | CRITICAL | `prepareOrchestration()` never checks `llamaManager.status`. It resolves the preset and attempts the LLM call regardless. If llama is "stopped", "starting", or "error", the request goes to `localhost:8080` which either refuses connection (fast error) or hangs (during startup, the port may be bound but not serving). |
| **Connection errors are user-unfriendly** | Medium | When llama is down, `streamChatCompletion()` throws a generic fetch error. The orchestrator catches it and shows "Model unavailable — the LLM server is not responding" but only AFTER the request timeout. |
| **No request queuing during swap** | High | When a swap is in progress (status "stopping" → "starting"), chat requests are still accepted. They'll fail with connection errors. No mechanism to queue them and retry when the new model is ready. |
| **Remote fallback only on rate limit/5xx** | Low | The auto-fallback from remote to local only triggers on `LLMError` with rate limit or 5xx. If the remote API hangs (no response), the request hangs too — no timeout fallback. |

---

## 5. Frontend State Management

### Current behavior

- `appStore.ts` persists `model` and `presetLabel` (just strings for display)
- `useLlamaStatus` subscribes to SSE stream with auto-reconnect
- `ModelPanel.tsx` fetches config + presets on mount and after token changes

### Gaps

| Issue | Severity | Description |
|-------|----------|-------------|
| **Persisted preset may not match server** | Medium | On page load, the store rehydrates the last `model` string from localStorage. But the backend may have restarted with a different default preset. `fetchState()` corrects this, but until it completes, the UI may show a stale model name. |
| **No global "model available" indicator** | Medium | The llama status is only visible inside the settings panel (`ModelPanel.tsx`). The main chat interface has no indication of whether the model is ready. Users can type and send without knowing. |
| **SSE reconnect loop can leak** | Low | `useLlamaStatus` uses a while loop with AbortController. If the component unmounts and remounts rapidly (React StrictMode, tab switching), multiple SSE connections can pile up briefly. The abort cleanup should prevent this, but the timing is tight. |

---

## 6. Router Mode Specific Issues

Router mode (`LLAMA_ROUTER_MODE=1`) is available but appears to be unused in practice:

| Issue | Severity | Description |
|-------|----------|-------------|
| **Router mode swap has 120s timeout** | Medium | `POST /models/load` uses a 120s timeout. During this time, the operation lock is held. No other lifecycle operations can proceed. |
| **No model unload** | Low | Router mode loads new models but never unloads old ones. With multiple swaps, VRAM accumulates until OOM. |
| **Router preset INI regenerated on every start** | Low | `_startInner()` regenerates the INI file from `MODEL_PRESETS` on every start, but the active preset may have been changed via swap. The INI always uses `DEFAULT_PRESET_ID` as the initially loaded model. |

---

## 7. Recommended Fixes (Priority Order)

### P0 — Critical (causes frozen/broken instances)

1. **Add swap/start timeout wrapper**: Wrap the entire `swap()` operation in a timeout (e.g., 90s). If it exceeds the timeout, force-kill any managed process, reset status to "error", and release the lock.

2. **Add health check resilience**: Require 3 consecutive health check failures before declaring "error". On error, auto-restart the health check with exponential backoff (2s, 4s, 8s, max 30s).

3. **Add chat request readiness gate**: In `prepareOrchestration()`, check `llamaManager.status` for local presets. If not "running", return an immediate error: "Model is ${status}, please wait or switch presets." Don't let requests hang.

4. **Add frozen process detection**: Track response latency. If `/health` succeeds but the last actual chat request took >30s without progress, flag the server as "degraded". After 2 degraded checks, auto-restart.

### P1 — High (causes poor UX)

5. **Add GPU memory cooldown**: After killing a llama process, wait for GPU memory release (check `nvidia-smi` or fixed 5s delay) before spawning the new one.

6. **Block chat input during transitions**: Expose llama status to the chat input component. Disable the send button when status is not "running" (for local presets) with a tooltip explaining why.

7. **Add request-level timeout**: Set a 60s timeout on `streamChatCompletion()` for local models. If exceeded, abort the request and surface a clear error.

8. **Verify process death after SIGKILL**: After SIGKILL in `_stopInner()`, poll `process.kill(pid, 0)` to confirm the process is actually dead before proceeding.

### P2 — Medium (quality of life)

9. **Auto-start on boot**: Add a `LLAMA_AUTO_START=1` env var that triggers `llamaManager.start()` on server boot instead of just probing.

10. **Add global model status indicator**: Show a small status dot in the main UI (status bar or chat header) so users know the model state without opening settings.

11. **Add probe retry**: Instead of a single probe on startup, retry 3 times with 2s intervals to catch slow-starting servers.

12. **Request queuing during swap**: When llama status is "starting", queue incoming chat requests (with a 30s timeout) and dispatch them when status becomes "running".

---

## Appendix: File Reference

| File | Role |
|------|------|
| `server/src/services/llamaManager.ts` | Process lifecycle, health check, operation lock |
| `server/src/routes/llama.ts` | REST API for start/stop/restart/swap/status |
| `server/src/routes/chat.ts` | Chat request handling, SSE streaming |
| `server/src/services/chatOrchestrator.ts` | LLM request orchestration, tool calling loop |
| `server/src/services/llmService.ts` | HTTP client for LLM API |
| `server/src/config/modelPresets.ts` | Preset definitions and CLI arg generation |
| `src/components/settings/ModelPanel.tsx` | UI for model selection and server controls |
| `src/hooks/useLlamaStatus.ts` | SSE subscription for llama status changes |
| `src/stores/appStore.ts` | Frontend state (persists model/presetLabel) |
