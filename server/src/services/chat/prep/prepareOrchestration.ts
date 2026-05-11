/**
 * prep/prepareOrchestration.ts
 *
 * Main pre-orchestration context assembly function. Combines model resolution,
 * tool selection, context gathering, system prompt construction, and message
 * payload assembly into a single atomic setup step.
 */

import { createLogger } from "../../../utils/logger.js";
import { getConversation } from "../../conversationStore.js";
import { getSessionState } from "../../sessionState.js";
import { isCodeRelated } from "../context/index.js";
import { buildSystemPrompt } from "../../systemPrompt.js";
import { buildLinkedProjectContext } from "./linkedProjectContext.js";
import { getCliToolContext, shouldInjectCliContext } from "../../tools/cliToolLayer.js";
import { DISCOVERABLE_TOOL_NAMES } from "../../tools/toolRouter.js";
import { repomapService } from "../../repomapService.js";
import { getMatchedPatterns } from "../../../config/taskPatterns.js";
import { enforceGuidanceBudget } from "../../guidance/budget.js";
import { getSkillRetriever, getSkillSubsystemAvailable } from "../../skills/skillBootstrap.js";
import { expandSearchQueries, formatQueryHints } from "../../queryExpander.js";
import { findPreset, resolveApiKey } from "../../../config/modelPresets.js";
import { resolvePreset } from "../../../config/presetOverrides.js";
import { buildMemoryContextSection } from "../../contextBuilders.js";
import type { PreOrchestrationParams, PreOrchestrationResult } from "./types.js";
import { getActivePreset, useNativeToolCalling, resolveRemoteConfig, ensureModelReady } from "./modelHelpers.js";
import {
  selectAndAugmentTools,
  gatherConditionalContext,
  assembleRequestPayload,
  resizeImageContent,
} from "./contextAssembly.js";

const log = createLogger("orchestrator");

/**
 * Shared pre-orchestration setup used by both `/chat` and `/chat/upload`.
 *
 * Returns null + an error string if the request should be rejected (e.g.
 * missing API key for a remote preset or model not ready).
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
    linkedProjectContext: buildLinkedProjectContext(session.getProjectId()),
  });

  // --- Prepare user content (resize images, expand queries) ---
  let userContent = params.userContent ?? message;
  if (remoteConfig && params.uploadedImagePath && Array.isArray(userContent)) {
    userContent = await resizeImageContent(userContent as import("../../../types/index.js").ContentPart[], params.uploadedImagePath);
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
