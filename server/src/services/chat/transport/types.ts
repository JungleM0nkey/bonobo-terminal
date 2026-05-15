/**
 * types.ts
 *
 * Shared types for the transport/ subfolder.
 */

import type { SamplingParams } from "../orchestrationPrep.js";
import type { ChatMessage, ToolDefinition } from "../../../types/index.js";

/** Parameters for initiating a single LLM stream request. */
export interface LLMRequestParams {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  nativeTools: boolean;
  samplingParams: SamplingParams;
  model?: string;
  remoteConfig?: { baseUrl: string; authHeader: string; modelId: string };
  isFollowUpRound: boolean;
  disableThinking: boolean;
  signal: AbortSignal;
  /** Per-preset max completion tokens. Falls back to llmService default (4096) when omitted. */
  presetMaxTokens?: number;
  /** Per-preset Anthropic extended-thinking budget. Only Anthropic-routed
   *  remote requests use this; local llama-server and other remote
   *  providers ignore it. */
  thinkingBudget?: number;
}

/** Parameters for fallback context needed when rebuilding the system prompt. */
export interface FallbackContext {
  cwd: string;
  tools: ToolDefinition[];
  sessionState?: string;
  repomap?: string;
  sshContext?: string;
  terminalContext?: string;
  model?: string;
  memoryContext?: string;
  userMessage: string;
  /** Path to user-uploaded image (for analyze_image hint in system prompt). */
  uploadedImagePath?: string;
  /** Mirror of PreOrchestrationParams.planMode — must survive remote→local fallback. */
  planMode?: boolean;
  /** Preset-provided system prompt extra. Was silently dropped on fallback pre-2026-04-24. */
  systemPromptExtra?: string;
}

/** Result of an LLM request attempt, including fallback. */
export type LLMRequestResult =
  | { ok: true; response: Response }
  | { ok: false; errorHandled: true };
