/**
 * SSE event union for `POST /api/chat`.
 *
 * Single source of truth for the 13 typed JSON events the backend emits
 * over the SSE stream, plus the `[DONE]` sentinel (which is a bare line
 * `data: [DONE]` and is not part of this discriminated union).
 *
 * Server emission sites (current as of 2026-04-26):
 *   - server/src/services/chat/chatOrchestrator.ts        — `tools`
 *   - server/src/services/chat/roundExecutor.ts           — `content`,
 *     `thinking`, `content_rollback`, `tool_calls`, `tool_call_delta`,
 *     `tool_executing`, `tool_result`, `error`
 *   - server/src/services/chat/orchestrationPrep.ts       — `usage`
 *   - server/src/services/chat/fallbackRouter.ts          — `auth_error`,
 *     `rate_limit`, `fallback`, `error`, `content`
 *   - server/src/services/chat/postRound/decideThinkingRescue.ts
 *                                                         — `content`
 *   - server/src/services/chat/postRound/truncationBannerEmitter.ts
 *                                                         — `content`
 *
 * Frontend consumer: `src/services/chat/sseReader.ts` (`readSSEStream`).
 *
 * Forward-compat policy: payload shapes use `.passthrough()` for fields
 * the server may add later (provider-specific `usage` keys, future
 * `auth_error` `status` codes, etc.). Adding a NEW event variant is a
 * breaking change that requires updating this union — both workspaces
 * fail to compile until they handle it.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// Per-event schemas
// ---------------------------------------------------------------------------

/** Active tools for this request (emitted once, before the first round). */
export const ToolsEventSchema = z
  .object({
    type: z.literal("tools"),
    names: z.array(z.string()),
  })
  .passthrough();
export type ToolsEvent = z.infer<typeof ToolsEventSchema>;

/** A streamed assistant content delta (also re-used for banners + recovery
 *  notices like the truncation banner and crash-recovery message). */
export const ContentEventSchema = z
  .object({
    type: z.literal("content"),
    content: z.string(),
  })
  .passthrough();
export type ContentEvent = z.infer<typeof ContentEventSchema>;

/** A streamed reasoning/thinking delta (separate channel from content). */
export const ThinkingEventSchema = z
  .object({
    type: z.literal("thinking"),
    content: z.string(),
  })
  .passthrough();
export type ThinkingEvent = z.infer<typeof ThinkingEventSchema>;

/** Roll back N characters from the live content buffer. Emitted when a
 *  tool-call round is detected mid-stream and the leaked content needs to
 *  be replaced by the structured `tool_calls` event that follows. */
export const ContentRollbackEventSchema = z
  .object({
    type: z.literal("content_rollback"),
    chars: z.number().int().nonnegative(),
  })
  .passthrough();
export type ContentRollbackEvent = z.infer<typeof ContentRollbackEventSchema>;

/** Final, complete tool-call list for the round. */
export const ToolCallsEventSchema = z
  .object({
    type: z.literal("tool_calls"),
    calls: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          // arguments are model-authored — keep loose
          arguments: z.unknown(),
        })
        .passthrough(),
    ),
  })
  .passthrough();
export type ToolCallsEvent = z.infer<typeof ToolCallsEventSchema>;

/** Partial value of an authored-content arg streaming live BEFORE the
 *  final `tool_calls` event. Carries the FULL accumulated value so far —
 *  consumers should replace, not concat. */
export const ToolCallDeltaEventSchema = z
  .object({
    type: z.literal("tool_call_delta"),
    tool_call_id: z.string(),
    name: z.string(),
    arg: z.enum(["content", "script", "code"]),
    partial: z.string(),
  })
  .passthrough();
export type ToolCallDeltaEvent = z.infer<typeof ToolCallDeltaEventSchema>;

/** Tool execution started (or progress heartbeat with `status`). */
export const ToolExecutingEventSchema = z
  .object({
    type: z.literal("tool_executing"),
    tool_call_id: z.string(),
    name: z.string(),
    status: z.string().optional(),
  })
  .passthrough();
export type ToolExecutingEvent = z.infer<typeof ToolExecutingEventSchema>;

/** Tool finished. `result` is either a raw string (legacy callers) or the
 *  structured `{ content, status, toolCallId }` envelope from `executeTool`. */
export const ToolResultPayloadSchema = z
  .union([
    z.string(),
    z.object({
      content: z.string(),
      status: z.string(),
      toolCallId: z.string().optional(),
    }),
  ]);

export const ToolResultEventSchema = z
  .object({
    type: z.literal("tool_result"),
    tool_call_id: z.string(),
    result: ToolResultPayloadSchema,
  })
  .passthrough();
export type ToolResultEvent = z.infer<typeof ToolResultEventSchema>;

/** Token usage roll-up emitted just before `[DONE]`. Provider-specific
 *  fields (`prompt_tokens_details`, etc.) flow through `.passthrough()`. */
export const UsageEventSchema = z
  .object({
    type: z.literal("usage"),
    usage: z
      .object({
        prompt_tokens: z.number(),
        completion_tokens: z.number(),
        total_tokens: z.number(),
      })
      .passthrough(),
  })
  .passthrough();
export type UsageEvent = z.infer<typeof UsageEventSchema>;

/** Per-tool-round usage snapshot. Emitted after each round completes (one
 *  event per `roundNumber`). The frontend appends to the assistant message's
 *  `roundUsage` array; the totals at end-of-turn are still carried by the
 *  single `usage` event. */
export const RoundUsageEventSchema = z
  .object({
    type: z.literal("round_usage"),
    /** 1-based round index within the assistant turn. */
    round: z.number().int().positive(),
    promptTokens: z.number().int().nonnegative(),
    completionTokens: z.number().int().nonnegative(),
    /** Wall-clock ms from round start to round-end SSE finalization. */
    ms: z.number().int().nonnegative(),
  })
  .passthrough();
export type RoundUsageEvent = z.infer<typeof RoundUsageEventSchema>;

/** Remote-to-local fallback notice. */
export const FallbackEventSchema = z
  .object({
    type: z.literal("fallback"),
    from: z.string(),
    reason: z.string(),
    retryAfter: z.number().nullable().optional(),
  })
  .passthrough();
export type FallbackEvent = z.infer<typeof FallbackEventSchema>;

/** Remote provider rate-limited the request. */
export const RateLimitEventSchema = z
  .object({
    type: z.literal("rate_limit"),
    error: z.string(),
    retryAfter: z.number().nullable().optional(),
  })
  .passthrough();
export type RateLimitEvent = z.infer<typeof RateLimitEventSchema>;

/** Remote auth error (401/403) — prompts user to fix key or switch model. */
export const AuthErrorEventSchema = z
  .object({
    type: z.literal("auth_error"),
    error: z.string(),
    status: z.number(),
  })
  .passthrough();
export type AuthErrorEvent = z.infer<typeof AuthErrorEventSchema>;

/** Terminal error event. Always followed by a bare `[DONE]` line. */
export const ErrorEventSchema = z
  .object({
    type: z.literal("error"),
    error: z.string(),
  })
  .passthrough();
export type ErrorEvent = z.infer<typeof ErrorEventSchema>;

/** Round-budget exhaustion notice. Emitted after the forced-finalization
 *  round (or its absence) when the orchestrator's `runRoundLoop` returned
 *  `kind: "max_rounds"`. The frontend renders a "Continue this task" CTA
 *  next to the assistant bubble.
 *
 *  Phase D of docs/roadmaps/2026-05-11-orchestrator-multi-step-finish-rate.md.
 */
export const MaxRoundsHitEventSchema = z
  .object({
    type: z.literal("max_rounds_hit"),
    /** Tool-round budget the orchestrator was running against. */
    roundsUsed: z.number().int().nonnegative(),
    /** Successful + denied + errored tool-call count across all rounds. */
    toolCallsCompleted: z.number().int().nonnegative(),
    /** Whether the last assistant message ended with pending tool_calls. */
    hadPendingToolCalls: z.boolean(),
    /** Char length of the synthesis round's content output (0 = empty). */
    contentLength: z.number().int().nonnegative(),
  })
  .passthrough();
export type MaxRoundsHitEvent = z.infer<typeof MaxRoundsHitEventSchema>;

/** Stream watchdog escalation. Emitted when the upstream LLM stream has gone
 *  silent past the soft (~30s) or hard (~60s) tier. Resets the client-side
 *  stale timer (the event itself is activity over the SSE channel). The
 *  abort fires later via the existing `error` event at the 180s hard cap. */
export const StreamWarningEventSchema = z
  .object({
    type: z.literal("stream_warning"),
    silentMs: z.number().int().nonnegative(),
    tier: z.enum(["soft", "hard"]),
    message: z.string().optional(),
  })
  .passthrough();
export type StreamWarningEvent = z.infer<typeof StreamWarningEventSchema>;

/** Lifecycle phases the install pipeline can broadcast. Mirrors
 *  `TERMINAL_PHASES` + transitional phases in
 *  `server/src/services/modelPortal/installPipeline/types.ts`. */
export const INSTALL_PROGRESS_PHASES = [
  "resolving",
  "selecting",
  "downloading",
  "benching",
  "tuning",
  "activating",
  "done",
  "failed",
  "cancelled",
  "awaiting_clarification",
] as const;

export const INSTALL_TERMINAL_PHASES = [
  "done",
  "failed",
  "cancelled",
  "awaiting_clarification",
] as const;
export type InstallTerminalPhase = (typeof INSTALL_TERMINAL_PHASES)[number];

/** Install-pipeline phase fanout into the chat SSE stream (Phase C, 2026-05-13).
 *  Bridged from `installPipelineEvents` by `install_model_for_hardware`
 *  so the chat UI can render the entire run inline instead of waiting on
 *  the macro tool's terminal return value. */
export const InstallProgressEventSchema = z
  .object({
    type: z.literal("install_progress"),
    runId: z.string(),
    phase: z.enum(INSTALL_PROGRESS_PHASES),
    bytesDone: z.number().int().nullable().optional(),
    bytesTotal: z.number().int().nullable().optional(),
    message: z.string().optional(),
    /** Only populated when `phase === "awaiting_clarification"`. Mirrors
     *  the resolver's candidate list so the inline UI can render a
     *  numbered chooser without an extra HTTP round-trip. */
    candidates: z
      .array(
        z
          .object({
            repoId: z.string(),
            trustTier: z.enum(["official", "trusted-requanter", "community"]),
            variant: z.string(),
            paramsB: z.number().nullable(),
            fitsAtAll: z.boolean(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();
export type InstallProgressEvent = z.infer<typeof InstallProgressEventSchema>;

// ---------------------------------------------------------------------------
// Discriminated union
// ---------------------------------------------------------------------------

/**
 * Every typed JSON SSE event the chat stream can emit.
 *
 * NOT included: the bare `[DONE]` sentinel, which is sent as `data: [DONE]`
 * (no JSON wrapper) and handled separately by the SSE parser.
 */
export const ChatSseEventSchema = z.discriminatedUnion("type", [
  ToolsEventSchema,
  ContentEventSchema,
  ThinkingEventSchema,
  ContentRollbackEventSchema,
  ToolCallsEventSchema,
  ToolCallDeltaEventSchema,
  ToolExecutingEventSchema,
  ToolResultEventSchema,
  UsageEventSchema,
  RoundUsageEventSchema,
  FallbackEventSchema,
  RateLimitEventSchema,
  AuthErrorEventSchema,
  ErrorEventSchema,
  MaxRoundsHitEventSchema,
  StreamWarningEventSchema,
  InstallProgressEventSchema,
]);
export type ChatSseEvent = z.infer<typeof ChatSseEventSchema>;

/** Discriminator literal — useful for narrowing without parsing. */
export type ChatSseEventType = ChatSseEvent["type"];
