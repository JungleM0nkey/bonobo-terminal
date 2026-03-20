/**
 * orchestrationPrep.ts
 *
 * Pure utility helpers and the pre-orchestration setup function, extracted from
 * chatOrchestrator.ts to keep the main orchestration loop focused on streaming
 * and tool execution.
 *
 * Exports:
 *   - isConnectionError()       — classify connection-level failures
 *   - estimateFallbackUsage()   — estimate token usage when the API omits counts
 *   - finalizeStream()          — emit usage + [DONE] + fire-and-forget memory extraction
 *   - waitForModelReady()       — wait for llamaManager to reach "running"
 *   - getActivePreset()         — resolve the currently active model preset
 *   - useNativeToolCalling()    — determine if native tools should be used
 *   - resolveRemoteConfig()     — resolve remote provider base URL + auth
 *   - prepareOrchestration()    — full pre-orchestration context assembly
 */

import { LLMError } from "./llmService.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("orchestrator");
import { endRequest, startRequest } from "./telemetryCollector.js";
import { extractAndSaveMemories } from "./memoryExtractor.js";
import { llamaManager } from "./llamaManager.js";
import { findPreset, resolveApiKey } from "../config/modelPresets.js";
import { selectToolsWithMeta } from "./toolRouter.js";
import type { ToolSelectionMeta } from "./toolRouter.js";
import { repomapService } from "./repomapService.js";
import { detectSSHSessions, buildSSHContext } from "./sshDetector.js";
import { ptyManager } from "./ptyManager.js";
import { getSessionState } from "./sessionState.js";
import { getConversation } from "./conversationStore.js";
import { isCodeRelated } from "./contextManager.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { memoryService } from "./memoryService.js";
import { getCliToolContext, shouldInjectCliContext } from "./cliToolLayer.js";
import type { ModelPreset } from "../config/modelPresets.js";
import type { ChatMessage, ToolDefinition } from "../types/index.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Max time to wait for model to become ready during a swap (request queuing). */
export const SWAP_WAIT_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Check if an error is a connection-level failure (not an LLM API error). */
export function isConnectionError(err: unknown, rawMsg: string): boolean {
  return (
    !(err instanceof LLMError) &&
    /fetch failed|unable to connect|econnrefused|network|timeout|socket.*closed|connection.*reset/i.test(rawMsg)
  );
}

/** Estimate fallback usage when the API doesn't provide token counts. */
export function estimateFallbackUsage(
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number },
  totalContentChars: number,
): void {
  if (usage.total_tokens === 0 && totalContentChars > 0) {
    usage.completion_tokens = Math.ceil(totalContentChars / 4);
    usage.total_tokens = usage.completion_tokens;
  }
}

/**
 * Finalize the SSE stream: emit usage, [DONE], and fire-and-forget memory extraction.
 * Consolidates the 3 duplicated exit paths that were previously in orchestrateChat.
 */
export async function finalizeStream(params: {
  accumulatedUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  totalContentChars: number;
  reqTelemetry: ReturnType<typeof startRequest>;
  writeSSE: (data: string) => Promise<void>;
  userMessage: string;
  finalAssistantContent: string;
  conversationId: string;
}): Promise<void> {
  estimateFallbackUsage(params.accumulatedUsage, params.totalContentChars);
  endRequest(params.reqTelemetry);
  if (params.accumulatedUsage.total_tokens > 0) {
    await params.writeSSE(
      JSON.stringify({ type: "usage", usage: params.accumulatedUsage }),
    );
  }
  await params.writeSSE("[DONE]");
  // Post-hoc memory extraction (fire-and-forget, never blocks response)
  if (params.userMessage && params.finalAssistantContent) {
    extractAndSaveMemories(
      params.userMessage,
      params.finalAssistantContent,
      params.conversationId,
    ).catch((err) => log.warn(`memory-extractor fire-and-forget error: ${getErrorMessage(err)}`));
  }
}

/**
 * Wait for llamaManager to enter "running" state.
 * Resolves true if running, false if timed out or entered error/stopped.
 */
export function waitForModelReady(timeoutMs: number): Promise<boolean> {
  if (llamaManager.status === "running") return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      llamaManager.off("status", handler);
      resolve(false);
    }, timeoutMs);

    const handler = (payload: { status: string }) => {
      if (payload.status === "running") {
        clearTimeout(timer);
        llamaManager.off("status", handler);
        resolve(true);
      } else if (payload.status === "stopped") {
        clearTimeout(timer);
        llamaManager.off("status", handler);
        resolve(false);
      } else if (payload.status === "error" && !llamaManager.autoRestartPending) {
        // Only give up on error if no auto-restart is coming
        clearTimeout(timer);
        llamaManager.off("status", handler);
        resolve(false);
      }
      // "starting" / "stopping" / "error" with pending restart -> keep waiting
    };
    llamaManager.on("status", handler);
  });
}

// ---------------------------------------------------------------------------
// Preset resolution helpers
// ---------------------------------------------------------------------------

/** Get the active model preset (or null). Exported for shared use across modules. */
export function getActivePreset(): ModelPreset | null {
  const config = llamaManager.getConfig();
  return (config.activePresetId ? findPreset(config.activePresetId) : undefined) ?? null;
}

/**
 * Whether the preset uses native tool calling.
 * Remote presets always support native tool calling.
 * Local presets check both the preset flag AND whether the running server actually supports it.
 */
export async function useNativeToolCalling(
  preset?: ModelPreset | null,
): Promise<boolean> {
  if (preset?.remote) return true; // Remote APIs always support OpenAI tools format
  if (!preset?.nativeToolCalling) return false;
  return llamaManager.supportsNativeTools();
}

/**
 * Resolve remote provider config from a preset.
 * Returns baseUrl + authHeader for remote presets, or undefined for local.
 */
export function resolveRemoteConfig(
  preset?: ModelPreset | null,
): { baseUrl: string; authHeader: string; modelId: string } | undefined {
  if (!preset?.remote || !preset.baseUrl) return undefined;
  const apiKey = resolveApiKey(preset);
  if (!apiKey) {
    throw new Error(
      `Remote model "${preset.id}" requires env var ${preset.apiKeyEnv} to be set`,
    );
  }
  return {
    baseUrl: preset.baseUrl,
    authHeader: `Bearer ${apiKey}`,
    modelId: preset.remoteModelId ?? preset.id,
  };
}

// ---------------------------------------------------------------------------
// Pre-orchestration context assembly
// ---------------------------------------------------------------------------

/** Sampling parameters forwarded to the LLM (re-exported for convenience). */
export interface SamplingParams {
  temperature?: number;
  topP?: number;
  minP?: number;
  repeatPenalty?: number;
  topK?: number;
  presencePenalty?: number;
  seed?: number;
}

/**
 * Assemble the common pre-orchestration context that both routes need:
 * tools, repomap, SSH context, preset resolution, system prompt, and messages.
 *
 * This avoids duplicating the session setup code in both route handlers.
 */
export interface PreOrchestrationParams {
  message: string;
  conversationId: string;
  model?: string | null;
  history?: ChatMessage[];
  /** For the upload route: multi-part user content instead of plain text. */
  userContent?: ChatMessage["content"];
  /** Frontend-provided sampling params (may be sparse — preset defaults fill gaps). */
  samplingParams?: SamplingParams;
}

export interface PreOrchestrationResult {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  preset: ModelPreset | null;
  remoteConfig: ReturnType<typeof resolveRemoteConfig>;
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
}

/**
 * Shared pre-orchestration setup used by both `/chat` and `/chat/upload`.
 *
 * Returns null + an error string if the request should be rejected (e.g.
 * missing API key for a remote preset).
 */
export async function prepareOrchestration(
  params: PreOrchestrationParams,
): Promise<
  | { ok: true; result: PreOrchestrationResult }
  | { ok: false; error: string }
> {
  const { message, conversationId, model, history } = params;

  const conv = getConversation(conversationId);
  const session = getSessionState(conversationId, conv?.cwd);

  // Store current user query for intent-driven filtering in web tools
  session.setQuery(message);

  // Extract task from first user message if not set
  if (!session.hasTask()) {
    session.setTask(message.slice(0, 100));
  }

  // Dynamically select tools based on user message
  const toolSelectionMeta = selectToolsWithMeta(message);
  const tools = toolSelectionMeta.tools;

  // Generate repomap only for code-related messages (saves ~1500 tokens)
  const repomap = isCodeRelated(message)
    ? await repomapService.generate(session.cwd)
    : "";

  // Detect SSH session from terminal scrollback
  let sshContext: string | undefined;
  let terminalContext: string | undefined;
  const scrollback = ptyManager.getScrollback(conversationId, 100);
  if (scrollback) {
    const sshSession = detectSSHSessions(scrollback);
    if (sshSession) {
      sshContext = buildSSHContext(sshSession);
    }

    // Extract recent terminal context (last 10 lines, skip mirrored AI output)
    const recentLines = scrollback.split("\n").slice(-10).join("\n");
    if (recentLines) {
      const filtered = recentLines
        .split("\n")
        .filter((l) => !l.includes("AI: exec_command") && !l.includes("──────────────"))
        .join("\n")
        .trim();
      if (filtered && filtered.length > 20) {
        terminalContext = filtered.slice(0, 1750); // ~500 tokens
      }
    }
  }

  // Resolve model preset and provider config
  const modelStr = model ?? undefined;
  const preset = (modelStr ? findPreset(modelStr) : null) ?? getActivePreset();
  if (preset?.remote && !resolveApiKey(preset)) {
    return { ok: false, error: "Remote model API key not configured" };
  }
  const remoteConfig = resolveRemoteConfig(preset);

  // Readiness gate: reject requests when local model isn't available
  if (!remoteConfig) {
    const status = llamaManager.status;
    if (status === "stopped") {
      return { ok: false, error: "Model is stopped. Start it from Settings or switch to a remote preset." };
    }
    if (status === "stopping") {
      log.info("Model is stopping (likely swapping) — queuing request (up to 30s)");
      const ready = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
      if (!ready) {
        return { ok: false, error: "Model shut down and did not restart. Try starting it from Settings." };
      }
    }
    if (status === "starting") {
      log.info("Model is starting — queuing request (up to 30s)");
      const ready = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
      if (!ready) {
        const finalStatus = llamaManager.status;
        const errDetail = finalStatus === "error" ? (llamaManager.error ?? "unknown") : finalStatus;
        return { ok: false, error: `Model did not become ready in time (${errDetail}). Try again or switch presets.` };
      }
      // Model is now running — fall through to continue normally
    }
    if (status === "error") {
      // If auto-restart is pending, wait for it instead of rejecting immediately
      if (llamaManager.autoRestartPending) {
        log.info("Model crashed but auto-restart pending — waiting up to 30s");
        const ready = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
        if (!ready) {
          const errDetail = llamaManager.error ?? "unknown error";
          return { ok: false, error: `Model crashed and auto-restart failed: ${errDetail}. Try restarting from Settings.` };
        }
        // Model recovered — fall through to continue normally
      } else {
        const errDetail = llamaManager.error ?? "unknown error";
        return { ok: false, error: `Model is in error state: ${errDetail}. Try restarting from Settings.` };
      }
    }
  }

  // Proactive memory injection: search MindBase for relevant past context
  let memoryContext: string | undefined;
  try {
    const memories = await memoryService.search(message, 5);
    if (memories.length > 0) {
      const relevant = memories.filter((m) => m.score > 0.3);
      if (relevant.length > 0) {
        memoryContext = relevant.map((m) => `- ${m.content}`).join("\n");
        log.info(`Injected ${relevant.length} relevant memories`);
      }
    }
  } catch (err) {
    // MindBase unavailable — degrade gracefully
    log.debug(`MindBase unreachable, skipping injection: ${getErrorMessage(err)}`);
  }

  // Build messages array: system prompt + history + new user message
  const nativeTools = await useNativeToolCalling(preset);
  const cliToolContext = shouldInjectCliContext(message) ? getCliToolContext() : "";
  const systemPrompt = buildSystemPrompt({
    cwd: session.cwd,
    tools,
    sessionState: session.serialize() || undefined,
    repomap: repomap || undefined,
    sshContext,
    terminalContext,
    model: remoteConfig?.modelId ?? modelStr,
    nativeToolCalling: nativeTools,
    memoryContext,
    cliToolContext: cliToolContext || undefined,
  });

  // The user content can be either plain text or multi-part (vision)
  const userContent = params.userContent ?? message;

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...(history ?? []),
    { role: "user", content: userContent },
  ];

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
  for (const key of Object.keys(mergedSampling) as (keyof SamplingParams)[]) {
    if (mergedSampling[key] === undefined) delete mergedSampling[key];
  }

  return {
    ok: true,
    result: {
      messages,
      tools,
      preset,
      remoteConfig,
      nativeTools,
      session,
      repomap,
      sshContext,
      terminalContext,
      memoryContext,
      toolSelectionMeta,
      samplingParams: mergedSampling,
      cliToolContextLength: cliToolContext.length,
    },
  };
}
