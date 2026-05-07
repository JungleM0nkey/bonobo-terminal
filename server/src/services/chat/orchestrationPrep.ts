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

import { LLMError } from "../llama/index.js";
import { createLogger } from "../../utils/logger.js";
import { trackedTask } from "../../utils/trackedTask.js";

const log = createLogger("orchestrator");
import { endRequest, startRequest } from "../telemetryCollector.js";
import { extractAndSaveMemories } from "../knowledge/memoryExtractor.js";
import { llamaManager } from "../llama/index.js";
import { findPreset, resolveApiKey, isNativeToolCalling } from "../../config/modelPresets.js";
import { resolvePreset } from "../../config/presetOverrides.js";
import { selectToolsWithMeta, DISCOVERABLE_TOOL_NAMES } from "../tools/toolRouter.js";
import type { ToolSelectionMeta } from "../tools/toolRouter.js";
import { SUB_AGENT_TOOLS } from "../../config/toolDefinitions.js";
import { repomapService } from "../repomapService.js";
import { ptyManager } from "../ptyManager.js";
import { getSessionState, setLastToolSelection } from "../sessionState.js";
import { getConversation } from "../conversationStore.js";
import { isCodeRelated } from "./contextManager.js";
import { buildSystemPrompt } from "../systemPrompt.js";
import { getCliToolContext, shouldInjectCliContext } from "../tools/cliToolLayer.js";
import {
  SSH_CONTEXT_PATTERN,
  TERMINAL_CONTEXT_PATTERN,
  buildSSHContextSection,
  buildTerminalContextSection,
  buildMemoryContextSection,
} from "../contextBuilders.js";
import { getMatchedPatterns } from "../../config/taskPatterns.js";
import { enforceGuidanceBudget } from "../guidance/budget.js";
import { getSkillRetriever, getSkillSubsystemAvailable } from "../skills/skillBootstrap.js";
import { expandSearchQueries, formatQueryHints } from "../queryExpander.js";
import type { ModelPreset } from "../../config/modelPresets.js";
import type { ChatMessage, ToolDefinition, ContentPart } from "../../types/index.js";
import { resizeImageForRemote } from "../../utils/imageResize.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Max time to wait for model to become ready during a swap (request queuing). */
export const SWAP_WAIT_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------
// Image resizing for remote APIs
// ---------------------------------------------------------------------------

/**
 * Resize image_url content parts for remote API compatibility.
 * Remote APIs often reject large base64 payloads (503/413).
 */
async function resizeImageContent(
  parts: ContentPart[],
  uploadedImagePath: string,
): Promise<ContentPart[]> {
  const result: ContentPart[] = [];
  for (const part of parts) {
    if (part.type === "image_url") {
      const resized = await resizeImageForRemote(uploadedImagePath, part.image_url.url);
      result.push({ type: "image_url", image_url: { url: resized } });
    } else {
      result.push(part);
    }
  }
  return result;
}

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
    trackedTask(
      extractAndSaveMemories(
        params.userMessage,
        params.finalAssistantContent,
        params.conversationId,
      ),
      "memory:extract",
    );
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

/** Get the active model preset with overrides applied (or null). Exported for shared use across modules. */
export function getActivePreset(): ModelPreset | null {
  const config = llamaManager.getConfig();
  if (!config.activePresetId) return null;
  // resolvePreset merges runtime overrides so trim budgets match the actual llama-server flags
  return resolvePreset(config.activePresetId) ?? findPreset(config.activePresetId) ?? null;
}

/**
 * Whether the preset uses native tool calling.
 * Remote presets always support native tool calling.
 * Local presets with forceNativeToolCalling bypass the /props runtime check.
 * Other local presets check both the preset flag AND whether the running server supports it.
 */
export async function useNativeToolCalling(
  preset?: ModelPreset | null,
): Promise<boolean> {
  if (preset?.remote) return true; // Remote APIs always support OpenAI tools format
  if (!isNativeToolCalling(preset!)) return false;
  // forceNativeToolCalling presets (e.g. Llama 3.1 arch) use their own built-in
  // tool calling template. Skip the /props runtime check — their template may not
  // expose chat_template_tool_use in /props but still handles tools natively.
  if (preset?.forceNativeToolCalling) return true;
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
// Private helpers for prepareOrchestration
// ---------------------------------------------------------------------------

/**
 * Gate: ensure the local model is ready before proceeding.
 * Returns `{ ok: true }` when the model is running, or `{ ok: false, error }`
 * with a user-facing message when the request should be rejected.
 *
 * Skipped entirely for remote presets (remoteConfig != null).
 */
async function ensureModelReady(): Promise<{ ok: true } | { ok: false; error: string }> {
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
  return { ok: true };
}

/**
 * Select tools via keyword matching and augment with sub-agent tools when the
 * active model lacks native vision and the message/attachment warrants it.
 *
 * Side effects: updates session trigger carry-forward and the Toolbox UI state.
 */
function selectAndAugmentTools(
  message: string,
  preset: ModelPreset | null,
  session: ReturnType<typeof getSessionState>,
  hasImage: boolean,
): { tools: ToolDefinition[]; toolSelectionMeta: ToolSelectionMeta } {
  // Dynamically select tools based on message keywords.
  // Remote models additionally get meta-tools (find_tool + call_tool) for
  // discovering tools the keyword router didn't match, and a higher tool cap.
  // Pass previous triggers for carry-forward on follow-up messages like "dig more".
  const toolSelectionMeta = selectToolsWithMeta(message, {
    remote: !!preset?.remote,
    previousTriggers: session.getPreviousTriggers(),
  });
  const tools = toolSelectionMeta.tools;

  // Update trigger carry-forward state for the next request
  session.updateTriggers(toolSelectionMeta.triggersFired);

  // Store last tool selection for the Toolbox UI
  setLastToolSelection({
    triggersFired: toolSelectionMeta.triggersFired,
    toolCount: tools.length,
    toolCap: toolSelectionMeta.toolCap,
    mcpToolsCount: toolSelectionMeta.mcpToolsCount,
    discoverableCount: toolSelectionMeta.discoverableCount ?? 0,
  });

  // Inject vision sub-agent tool when the active model lacks native vision.
  // Always inject when an image is attached (the model needs the tool to see it).
  // Without an attachment, only inject on explicit image-analysis keywords to avoid
  // false positives on generic words like "describe" or "look at".
  if (!preset?.vision) {
    const imageAnalysisKeywords = /\b(?:image|photo|picture|screenshot|screen\s*shot)\b.*\b(?:analy[sz]e|describe|read|extract|ocr|what'?s in)\b|\b(?:analy[sz]e|describe|read|extract|ocr|what'?s in)\b.*\b(?:image|photo|picture|screenshot|screen\s*shot)\b|\.(?:png|jpg|jpeg|webp|gif)\b/i;
    if (hasImage || imageAnalysisKeywords.test(message)) {
      const addedNames = new Set(tools.map((t) => t.name));
      for (const tool of SUB_AGENT_TOOLS) {
        if (!addedNames.has(tool.name)) {
          tools.push(tool);
          addedNames.add(tool.name);
        }
      }
    }
  }

  return { tools, toolSelectionMeta };
}

/**
 * Conditionally gather SSH context and terminal scrollback based on message
 * content pattern matching.  Returns undefined for sections that weren't needed.
 */
function gatherConditionalContext(
  message: string,
  conversationId: string,
): { sshContext: string | undefined; terminalContext: string | undefined } {
  const wantSSH = SSH_CONTEXT_PATTERN.test(message);
  const wantTerminal = TERMINAL_CONTEXT_PATTERN.test(message);

  let sshContext: string | undefined;
  let terminalContext: string | undefined;
  if (wantSSH || wantTerminal) {
    if (wantSSH) {
      // SSH detection still needs raw scrollback — sshDetector regexes
      // against multi-line text, not structured blocks.
      const scrollback = ptyManager.getScrollback(conversationId, 100);
      if (scrollback) {
        sshContext = buildSSHContextSection(conversationId, scrollback);
      }
    }
    if (wantTerminal) {
      const blocks = ptyManager.getBlocks(conversationId, { limit: 20 });
      terminalContext = buildTerminalContextSection(blocks);
    }
  }
  return { sshContext, terminalContext };
}

/**
 * Sanitize history for tool calling mode compatibility and merge sampling
 * parameters (frontend overrides win over preset defaults).
 */
function assembleRequestPayload(
  systemPrompt: string,
  sanitizedHistory: ChatMessage[],
  userContent: ChatMessage["content"],
  preset: ModelPreset | null,
  frontendSampling: SamplingParams | undefined,
): { messages: ChatMessage[]; samplingParams: SamplingParams } {
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...sanitizedHistory,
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
  const mergedSampling: SamplingParams = { ...presetSampling, ...frontendSampling };
  for (const key of Object.keys(mergedSampling) as (keyof SamplingParams)[]) {
    if (mergedSampling[key] === undefined) delete mergedSampling[key];
  }

  return { messages, samplingParams: mergedSampling };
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
  /** Path to user-uploaded image (for system prompt context). */
  uploadedImagePath?: string;
  /** Explicit project ID selected by the user in the chat UI.
   *  When set, artifact-producing tools link files/scripts to this project. */
  projectId?: string;
  /** Enable Plan-First Workflow instruction injection. Frontend is source of truth; not persisted server-side. */
  planMode?: boolean;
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
  /** IDs of task patterns injected into the system prompt. */
  patternsInjected: string[];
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
  const { message, conversationId, model, history, projectId } = params;

  // --- Session setup ---
  const conv = getConversation(conversationId);
  const session = getSessionState(conversationId, conv?.cwd);
  session.setQuery(message);
  if (!session.hasTask()) {
    session.setTask(message.slice(0, 100));
  }
  // Bind the user-selected project so artifact tools route files there
  if (projectId) {
    session.setProjectId(projectId);
  }

  // --- Resolve model preset and provider config ---
  const modelStr = model ?? undefined;
  const preset = (modelStr ? (resolvePreset(modelStr) ?? findPreset(modelStr)) : null) ?? getActivePreset();
  if (preset?.remote && !resolveApiKey(preset)) {
    return { ok: false, error: "Remote model API key not configured" };
  }
  const remoteConfig = resolveRemoteConfig(preset);

  // --- Ensure local model is ready (skipped for remote presets) ---
  if (!remoteConfig) {
    const gate = await ensureModelReady();
    if (!gate.ok) return gate;
  }

  // --- Select tools + inject sub-agent tools ---
  const { tools, toolSelectionMeta } = selectAndAugmentTools(
    message, preset, session, !!params.uploadedImagePath,
  );

  // --- Gather conditional context (SSH, terminal, memory, repomap) ---
  const repomap = isCodeRelated(message)
    ? await repomapService.generate(session.cwd)
    : "";
  const { sshContext, terminalContext } = gatherConditionalContext(message, conversationId);
  const memoryContext = await buildMemoryContextSection(message);

  // --- Task patterns + skill retrieval (parallel) + query expansion ---
  const [patternResult, skillBodies] = await Promise.all([
    getMatchedPatterns(message, toolSelectionMeta.triggersFired),
    getSkillSubsystemAvailable()
      ? getSkillRetriever().retrieve(message).catch((err) => {
          log.warn(`skill retrieval error: ${String(err)}`);
          return [] as string[];
        })
      : Promise.resolve([] as string[]),
  ]);
  if (patternResult.ids.length > 0) {
    log.info(`Task patterns matched: ${patternResult.ids.join(", ")}`);
  }

  const { taskPatternSection, skillSection } = enforceGuidanceBudget(
    patternResult.prompts,
    skillBodies,
  );

  // --- Build system prompt ---
  const nativeTools = await useNativeToolCalling(preset);
  const cliToolContext = shouldInjectCliContext(message)
    ? getCliToolContext(DISCOVERABLE_TOOL_NAMES.size)
    : "";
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
    uploadedImagePath: params.uploadedImagePath,
    taskPatterns: taskPatternSection.length > 0 ? taskPatternSection : undefined,
    skillBodies: skillSection.length > 0 ? skillSection : undefined,
    systemPromptExtra: preset?.systemPromptExtra,
    planMode: params.planMode,
  });

  // --- Prepare user content (resize images, expand queries) ---
  let userContent = params.userContent ?? message;
  if (remoteConfig && params.uploadedImagePath && Array.isArray(userContent)) {
    userContent = await resizeImageContent(userContent as ContentPart[], params.uploadedImagePath);
  }
  if (patternResult.ids.includes("web-research") && typeof userContent === "string" && !remoteConfig) {
    const expanded = await expandSearchQueries(message);
    if (expanded) {
      userContent = userContent + formatQueryHints(expanded);
      log.info(`Query expansion: ${expanded.length} queries generated`);
    } else {
      log.debug("Query expansion: skipped (unavailable or too short)");
    }
  }

  // --- Sanitize history + assemble final request payload ---
  const sanitizedHistory = (history ?? []).map((msg) => {
    if (!nativeTools && msg.role === "tool") {
      const toolName = (msg as unknown as Record<string, unknown>).name ?? "tool";
      return { role: "user" as const, content: `[Tool result from ${toolName}]: ${typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content)}` };
    }
    return msg;
  });
  const { messages, samplingParams } = assembleRequestPayload(
    systemPrompt, sanitizedHistory, userContent, preset, params.samplingParams,
  );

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
      samplingParams,
      cliToolContextLength: cliToolContext.length,
      patternsInjected: patternResult.ids,
    },
  };
}
