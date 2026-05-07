/**
 * prep/contextAssembly.ts
 *
 * Helpers that assemble per-request context from session state, tools, and
 * environment:
 *   - resizeImageContent()        — resize image parts for remote API compatibility
 *   - selectAndAugmentTools()     — keyword-based tool selection + sub-agent injection
 *   - gatherConditionalContext()  — SSH / terminal scrollback based on message patterns
 *   - assembleRequestPayload()    — final messages array + merged sampling params
 */

import { selectToolsWithMeta, DISCOVERABLE_TOOL_NAMES } from "../../tools/toolRouter.js";
import type { ToolSelectionMeta } from "../../tools/toolRouter.js";
import { SUB_AGENT_TOOLS } from "../../../config/toolDefinitions.js";
import { ptyManager } from "../../ptyManager.js";
import type { getSessionState } from "../../sessionState.js";
import { setLastToolSelection } from "../../sessionState.js";
import {
  SSH_CONTEXT_PATTERN,
  TERMINAL_CONTEXT_PATTERN,
  buildSSHContextSection,
  buildTerminalContextSection,
} from "../../contextBuilders.js";
import { resizeImageForRemote } from "../../../utils/imageResize.js";
import type { ModelPreset } from "../../../config/modelPresets.js";
import type { ChatMessage, ToolDefinition, ContentPart } from "../../../types/index.js";
import type { SamplingParams } from "./types.js";

/**
 * Resize image_url content parts for remote API compatibility.
 * Remote APIs often reject large base64 payloads (503/413).
 */
export async function resizeImageContent(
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

/**
 * Select tools via keyword matching and augment with sub-agent tools when the
 * active model lacks native vision and the message/attachment warrants it.
 *
 * Side effects: updates session trigger carry-forward and the Toolbox UI state.
 */
export function selectAndAugmentTools(
  message: string,
  preset: ModelPreset | null,
  session: ReturnType<typeof getSessionState>,
  hasImage: boolean,
): { tools: ToolDefinition[]; toolSelectionMeta: ToolSelectionMeta } {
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

  // Suppress TS warning — DISCOVERABLE_TOOL_NAMES is referenced to ensure barrel
  // import side-effects run (registers discoverable tool names); not unused.
  void DISCOVERABLE_TOOL_NAMES;

  return { tools, toolSelectionMeta };
}

/**
 * Conditionally gather SSH context and terminal scrollback based on message
 * content pattern matching.
 */
export function gatherConditionalContext(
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
export function assembleRequestPayload(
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
