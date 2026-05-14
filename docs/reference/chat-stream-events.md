# Chat SSE Event Reference

The chat endpoint (`POST /api/chat`) returns an SSE stream. Every line is one of:

- `data: [DONE]` — terminal sentinel (not a JSON event).
- `data: <json>` — one of the discriminated-union variants below.

Schema is owned by `shared/src/chatStream.ts` (`ChatSseEventSchema`). Both the
server emit sites and the frontend SSE reader run the same Zod schema, so adding
a new variant or changing a payload requires updating one file.

This doc enumerates each event, the emit site, and the rendering contract the
frontend honours. Keep it in sync with the schema — if you add a variant,
update both this file and `CLAUDE.md`'s conventions section.

---

## `tools`

Emitted once before the first round. Tells the frontend which tools the model
will see.

```json
{ "type": "tools", "names": ["read_file", "exec_command", "..."] }
```

- Emit: `chatOrchestrator.ts`
- UI: Updates the live "active tools" pill row.

---

## `content`

Streamed assistant content delta. Also used for banners + crash-recovery
messages (the payload is just a string).

```json
{ "type": "content", "content": "hello " }
```

- Emit: `roundExecutor.ts`, `fallbackRouter.ts`, `postRound/*`
- UI: Appended to the assistant bubble's accumulating buffer.

---

## `thinking`

Reasoning/thinking delta. Separate channel from `content` so the frontend can
render the model's chain-of-thought distinctly from the final answer.

```json
{ "type": "thinking", "content": "let me check the file..." }
```

- Emit: `roundExecutor.ts`
- UI: Shown in the assistant bubble's thinking foldout.

---

## `content_rollback`

Roll back N characters from the live content buffer. Emitted when a tool-call
round is detected mid-stream and the leaked content needs to be replaced by
the structured `tool_calls` event that follows.

```json
{ "type": "content_rollback", "chars": 42 }
```

- Emit: `roundExecutor.ts`
- UI: Truncates the live content by `chars` characters.

---

## `tool_calls`

Final, complete tool-call list for the round.

```json
{
  "type": "tool_calls",
  "calls": [
    { "id": "tc_1", "name": "read_file", "arguments": { "path": "x" } }
  ]
}
```

- Emit: `roundExecutor.ts` (after tool-call parser flushes)
- UI: Renders the tool-call chip(s); request approval if needed.

---

## `tool_call_delta`

Partial value of an authored-content arg (`write_file` / `exec_script` /
`exec_tool_chain`) streaming live BEFORE the final `tool_calls` event.
`partial` is the FULL accumulated value so far — consumers should replace,
not concat.

```json
{
  "type": "tool_call_delta",
  "tool_call_id": "tc_1",
  "name": "write_file",
  "arg": "content",
  "partial": "hello wo"
}
```

- Emit: `roundExecutor.ts` (throttled via `argDeltaBuffer` at ~80ms cadence)
- UI: Updates the eager-render preview inside the tool-call chip.

---

## `tool_executing`

Tool execution started (or progress heartbeat with `status`).

```json
{ "type": "tool_executing", "tool_call_id": "tc_1", "name": "read_file", "status": "reading..." }
```

- Emit: tool executor via `onProgress` (legacy string-based callback)
- UI: Renders a "running" indicator on the tool-call chip.

---

## `tool_result`

Tool finished. `result` is either a raw string (legacy callers) or the
structured `{ content, status, toolCallId }` envelope from `executeTool`.

```json
{
  "type": "tool_result",
  "tool_call_id": "tc_1",
  "result": { "content": "...", "status": "success", "toolCallId": "tc_1" }
}
```

- Emit: tool executor on completion
- UI: Renders the tool-call chip's result, removes the "running" indicator.

---

## `usage`

Token usage roll-up emitted just before `[DONE]`. Provider-specific fields
(`prompt_tokens_details`, etc.) flow through `.passthrough()`.

```json
{
  "type": "usage",
  "usage": { "prompt_tokens": 100, "completion_tokens": 50, "total_tokens": 150 }
}
```

- Emit: `orchestrationPrep.ts`
- UI: Updates the streaming-stats panel (tokens, t/s, context used).

---

## `fallback`

Remote → local fallback notice.

```json
{ "type": "fallback", "from": "kimi-k2", "reason": "rate_limit", "retryAfter": 60 }
```

- Emit: `fallbackRouter.ts`
- UI: Italicised banner above the assistant message.

---

## `rate_limit`

Remote provider rate-limited the request.

```json
{ "type": "rate_limit", "error": "429 too many", "retryAfter": 30 }
```

- Emit: `fallbackRouter.ts`
- UI: Replaces the last message body with a "rate limited" notice.

---

## `auth_error`

Remote auth error (401/403) — prompts user to fix key or switch model.

```json
{ "type": "auth_error", "error": "invalid token", "status": 401 }
```

- Emit: `fallbackRouter.ts`
- UI: Inline `<!--AUTH_ERROR:...-->` marker, surfaces a Settings prompt.

---

## `error`

Terminal error event. Always followed by a bare `[DONE]` line. Receiver
should treat the stream as over and not expect further events.

```json
{ "type": "error", "error": "stream stalled" }
```

- Emit: `streamErrorClassifier.ts`, `chatOrchestrator.ts` outer catch
- UI: Replaces the last message with the error text.

---

## `stream_warning` (Phase A2, 2026-05-13)

Upstream LLM stream has gone silent past one of the watchdog tiers. The
stream is still alive — this is a side-effect emission. The hard cap fires
later via the existing `error` event at the 180s mark.

```json
{ "type": "stream_warning", "tier": "soft", "silentMs": 30000 }
{ "type": "stream_warning", "tier": "hard", "silentMs": 60000, "message": "provider unresponsive" }
```

- Emit: `streamReader.ts` → `armStallWatchdog` → `onIdleTier` callback in
  `executeRound.ts`
- UI: Sets `streamWarnByConv` in `useUIStore`; `<StreamingPill>` shows
  yellow "slow" (soft) or red "provider stalled" (hard).

Tier thresholds are configurable via `limits.json`:
- `remoteStallWarnSoftMs` (default 30000ms) — env `REMOTE_STALL_WARN_SOFT_MS`
- `remoteStallWarnHardMs` (default 60000ms) — env `REMOTE_STALL_WARN_HARD_MS`

Local requests get warn tiers disabled (the 60s local stall is too close to
the hard-tier threshold to be useful).

---

## `install_progress` (Phase C1, 2026-05-13)

Inline install-pipeline progress. Bridged from `installPipelineEvents` by
the `install_model_for_hardware` macro tool so the chat UI can render the
run end-to-end without subscribing to `/api/install-runs/:id/sse`
separately.

```json
{ "type": "install_progress", "runId": "ir_abc", "phase": "downloading", "bytesDone": 12000000, "bytesTotal": 50000000 }
{ "type": "install_progress", "runId": "ir_abc", "phase": "done" }
{ "type": "install_progress", "runId": "ir_def", "phase": "awaiting_clarification", "candidates": [{ "repoId": "Qwen/Qwen3-8B-Instruct-GGUF", "trustTier": "official", "variant": "Q4_K_M", "paramsB": 8, "fitsAtAll": true }] }
```

- Phases: `resolving`, `selecting`, `downloading`, `benching`, `tuning`,
  `activating`, `done`, `failed`, `cancelled`, `awaiting_clarification`.
- Byte-progress events are throttled to ~1 Hz so a fast GGUF download
  doesn't flood the SSE channel.
- `candidates` is populated only when `phase === "awaiting_clarification"`.
- Emit: `installModelForHardware.ts` via the new `ctx.emitSse` callback
  surface added in Phase C2.
- UI: Folded into `useChatInstallRunsStore` keyed by `runId`. Terminal
  phases (except `awaiting_clarification`) auto-GC after 60s.

`INSTALL_TERMINAL_PHASES` is exported from `@bonobo/shared-schemas` and
shared between server (`installPipeline/types.ts`) and client
(`hooks/modelPortal/useInstallRun.ts`) — single source of truth.

---

## `[DONE]`

Bare line, not a JSON event. Always the LAST line of the stream.

```
data: [DONE]
```

- Emit: every terminal write site (`finalizeStream`, error catches)
- UI: Terminates the SSE read loop and finalises the assistant message.

---

## Adding a new event variant

1. Add the per-event schema in `shared/src/chatStream.ts`.
2. Add it to `ChatSseEventSchema`'s discriminated union (compile fail on the
   `_exhaustive: never` guard in `src/services/chat/dispatcher.ts` forces a
   handler on the frontend).
3. Add a corresponding `callbacks.on*` entry in `src/services/chat/types.ts`.
4. Add a round-trip fixture to `shared/src/__tests__/chatStream.test.ts`.
5. Document it here.

Forward-compat: payload shapes use `.passthrough()` so the server can add new
optional fields without breaking the client.
