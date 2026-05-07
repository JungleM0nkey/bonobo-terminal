/**
 * prep/types.ts
 *
 * Shared constants, interfaces, and type definitions for the orchestration
 * preparation pipeline.
 */

import type { ChatMessage, ToolDefinition } from "../../../types/index.js";
import type { ToolSelectionMeta } from "../../tools/toolRouter.js";
import type { ModelPreset } from "../../../config/modelPresets.js";
import type { getSessionState } from "../../sessionState.js";

/** Max time to wait for model to become ready during a swap (request queuing). */
export const SWAP_WAIT_TIMEOUT_MS = 30_000;

/** Sampling parameters forwarded to the LLM. */
export interface SamplingParams {
  temperature?: number;
  topP?: number;
  minP?: number;
  repeatPenalty?: number;
  topK?: number;
  presencePenalty?: number;
  seed?: number;
}

/** Parameters accepted by prepareOrchestration. */
export interface PreOrchestrationParams {
  message: string;
  conversationId: string;
  model?: string | null;
  history?: ChatMessage[];
  /** For the upload route: multi-part user content instead of plain text. */
  userContent?: ChatMessage["content"];
  /** Frontend-provided sampling params (may be sparse — preset defaults fill gaps). */
  samplingParams?: SamplingParams;
  /** Path to user-uploaded image (for system prompt context). */
  uploadedImagePath?: string;
  /** Explicit project ID selected by the user in the chat UI. */
  projectId?: string;
  /** Enable Plan-First Workflow instruction injection. */
  planMode?: boolean;
}

/** Result returned by prepareOrchestration on success. */
export interface PreOrchestrationResult {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  preset: ModelPreset | null;
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined;
  nativeTools: boolean;
  session: ReturnType<typeof getSessionState>;
  repomap: string;
  sshContext: string | undefined;
  terminalContext: string | undefined;
  memoryContext: string | undefined;
  toolSelectionMeta: ToolSelectionMeta;
  /** Merged sampling params: frontend overrides → preset defaults. */
  samplingParams: SamplingParams;
  /** Length of CLI tool context injected (0 when keyword-gated out). */
  cliToolContextLength: number;
  /** IDs of task patterns injected into the system prompt. */
  patternsInjected: string[];
}
