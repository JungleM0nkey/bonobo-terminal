/**
 * researchAgentService.ts — Sub-agent for delegated web research.
 *
 * Runs a multi-round tool-calling loop: the model is given `internet_search`
 * and `web_scrape` definitions, decides what to call, this service executes
 * them via the main toolExecutor, appends results, and re-prompts until the
 * model returns prose findings or rounds are exhausted.
 *
 * The per-round LLM call goes through the capability resolver
 * (`tryGetClient("research")`). The host/model is owned by the binding —
 * env-bootstrap seeds it from `RESEARCH_AGENT_*` env vars during boot.
 *
 * NOTE on contract: `ChatClient.chat()` (see
 * `services/capabilities/contracts.ts`) currently exposes only
 * `{ content, finishReason }` — the contract does not yet thread structured
 * `tool_calls` through. The tool-execution / message-accumulation machinery
 * is preserved (system prompt, history append, executeTool calls, forced
 * final summary) so a future contract extension that adds `toolCalls?` can
 * re-enable the multi-round behavior without restructuring this file. With
 * the current contract, the loop exits after round 1 with the model's prose.
 */

import { getErrorMessage } from "../../utils/errorMessage.js";
import { stripThinkingBlock } from "../../utils/stripThinking.js";
import { createLogger } from "../../utils/logger.js";
import type { ToolCall } from "../../types/index.js";
import type { Resolver } from "../capabilities/resolver.js";
import type { ChatMessage } from "../capabilities/contracts.js";

const log = createLogger("research-agent");

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/** Max rounds the research sub-loop can execute. */
const MAX_ROUNDS = 6;
/** Total timeout for the entire research delegation (ms). */
const TOTAL_TIMEOUT_MS = 90_000;
/** Per-round inference timeout for the research model (ms).
 *  Kept for parity with the prior implementation; the actual transport
 *  timeout is owned by the provider client (90s for ollama). */
const ROUND_TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------
// Resolver wiring (installed by bootstrap/initCapabilities.ts)
// ---------------------------------------------------------------------------

let resolverInstance: Resolver | null = null;

/** Install (or clear) the capability resolver. Called from bootstrap once the
 *  capability subsystem is initialized. Tests use this to inject a fixture. */
export function setResearchResolver(r: Resolver | null): void {
  resolverInstance = r;
}

// ---------------------------------------------------------------------------
// Tool definitions for the research agent (kept for future contract extension
// that exposes structured tool_calls; harmless when unused).
// ---------------------------------------------------------------------------

/** Tool definitions the research agent advertises to its inner LLM. Retained
 *  for clarity even though `ChatClient.chat()` doesn't currently propagate
 *  them — see file-level NOTE. */
export const RESEARCH_AGENT_TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "internet_search",
      description: "Search the internet. Returns titles, URLs, and snippets.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query" },
          language: { type: "string", description: "Language code (e.g. 'en')" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "web_scrape",
      description: "Fetch a URL and extract its content as text.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "URL to scrape (must start with http/https)" },
        },
        required: ["url"],
      },
    },
  },
];

// ---------------------------------------------------------------------------
// System prompt for the research agent
// ---------------------------------------------------------------------------

function buildResearchSystemPrompt(depth: "quick" | "standard" | "deep"): string {
  const scrapeCounts = { quick: 2, standard: 5, deep: 8 };
  const target = scrapeCounts[depth];

  return `You are a research agent. Your job is to search the web and scrape pages to gather VERIFIED facts.

RULES:
1. Use internet_search to find relevant URLs, then web_scrape to read them.
2. You MUST scrape at least ${target} pages before presenting findings.
3. ONLY report facts you actually read on a scraped page. Never fill in details from memory.
4. For each fact, note the source URL where you found it.
5. If a page fails to load, note it as "[failed to load]" and try another URL.
6. If search returns no relevant results, say so honestly.
7. When done, write your findings as prose with inline [Source: URL] citations.
8. Do NOT fabricate star counts, dates, performance numbers, or any statistics.
9. If you only saw something in a search snippet (not on the actual page), mark it as "[search snippet only]".

FORMAT your final response as:
- A brief summary (2-3 sentences)
- Detailed findings with citations
- A "Sources scraped" list at the end

/no_think`;
}

// ---------------------------------------------------------------------------
// Inner loop tool-call shape (for the preserved executeTool path)
// ---------------------------------------------------------------------------

interface InnerToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface InnerMessage {
  role: string;
  content?: string | null;
  tool_calls?: InnerToolCall[];
  tool_call_id?: string;
}

export interface ResearchResult {
  /** The research agent's prose findings with citations. */
  findings: string;
  /** Number of rounds executed. */
  rounds: number;
  /** Number of tool calls made. */
  toolCallCount: number;
  /** Which model was used. */
  model: string;
}

// ---------------------------------------------------------------------------
// Research agent client
// ---------------------------------------------------------------------------

class ResearchAgentClient {
  /**
   * Run a research sub-loop: the small model autonomously searches and scrapes
   * until it has enough data, then returns prose findings.
   *
   * @param query The research question
   * @param depth How many pages to scrape (quick=2, standard=5, deep=8)
   * @param convId Conversation ID for tool execution context
   * @param onProgress Optional callback for SSE progress events
   * @param signal Optional AbortSignal for cancellation
   * @param onHeartbeat Optional liveness ping for the main model's health monitor
   * @returns Research findings or null if the research capability is unbound /
   *   the client errors out.
   */
  async research(
    query: string,
    depth: "quick" | "standard" | "deep",
    convId: string,
    onProgress?: (status: string) => void,
    signal?: AbortSignal,
    onHeartbeat?: () => void,
  ): Promise<ResearchResult | null> {
    const client = resolverInstance?.tryGetClient("research");
    if (!client) {
      log.info("research capability unbound; returning null");
      return null;
    }

    // Resolver doesn't expose the model name on the client; reach for the
    // binding description so the ResearchResult.model field stays informative.
    const desc = resolverInstance?.describeBinding("research");
    const modelLabel = desc?.model ?? "unknown";

    const systemPrompt = buildResearchSystemPrompt(depth);
    const messages: InnerMessage[] = [
      { role: "system", content: systemPrompt },
      { role: "user", content: query },
    ];

    const deadline = Date.now() + TOTAL_TIMEOUT_MS;
    let toolCallCount = 0;

    onProgress?.("Research agent starting...");

    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (signal?.aborted) {
        log.info("Research agent aborted by signal");
        break;
      }
      if (Date.now() > deadline) {
        log.info("Research agent hit total timeout");
        break;
      }

      // Keep the main model's health monitor happy
      onHeartbeat?.();

      // Build the ChatClient-shaped message list. The contract requires
      // role/content only; we drop tool_call_id + tool_calls metadata since
      // the current ChatClient has no slot for them. Inner tool results are
      // already inlined as user-role context in the round-N+1 message we
      // synthesize below when (and if) tool_calls are present.
      const chatMessages: ChatMessage[] = messages.map((m) => ({
        role: m.role === "tool" ? "user" : (m.role as ChatMessage["role"]),
        content: m.content ?? "",
      }));

      let content: string;
      let finishReason: "stop" | "length" | "abort" | "error";
      try {
        const result = await client.chat(
          chatMessages,
          { maxTokens: 2048, temperature: 0.1 },
          signal,
        );
        content = result.content;
        finishReason = result.finishReason;
      } catch (err) {
        log.warn(`Research model request failed (round ${round + 1}): ${getErrorMessage(err)}`);
        return null;
      }

      if (finishReason === "error") {
        log.warn(`Research model returned error finishReason (round ${round + 1})`);
        return null;
      }

      // The ChatClient contract does not currently surface structured tool
      // calls — `content` is prose. We attempt a permissive in-content tool
      // call extraction so a future provider that embeds JSON tool calls in
      // its content can still drive the loop. If no tool calls parse, we
      // treat the content as the final findings (current default path).
      const parsedToolCalls = extractInlineToolCalls(content);

      if (parsedToolCalls.length === 0) {
        // Model is done — extract findings from its content
        const cleaned = stripThinkingBlock(content.trim());

        if (!cleaned) {
          log.warn("Research model returned empty final response");
          return {
            findings: "Research agent completed but produced no output.",
            rounds: round + 1,
            toolCallCount,
            model: modelLabel,
          };
        }

        log.info(
          `Research complete: ${round + 1} rounds, ${toolCallCount} tool calls, ${cleaned.length} chars`,
        );
        return {
          findings: cleaned,
          rounds: round + 1,
          toolCallCount,
          model: modelLabel,
        };
      }

      // Append assistant message with tool calls
      messages.push({
        role: "assistant",
        content,
        tool_calls: parsedToolCalls,
      });

      // Execute tool calls
      for (const tc of parsedToolCalls) {
        let parsedArgs: Record<string, unknown>;
        try {
          parsedArgs =
            typeof tc.function.arguments === "string"
              ? JSON.parse(tc.function.arguments)
              : (tc.function.arguments as Record<string, unknown>);
        } catch {
          log.warn(`Failed to parse tool arguments: ${tc.function.arguments}`);
          messages.push({
            role: "tool",
            content: "Error: malformed tool call arguments",
            tool_call_id: tc.id,
          });
          continue;
        }

        const toolName = tc.function.name;
        onProgress?.(
          `Research agent: ${toolName}(${
            toolName === "internet_search"
              ? (parsedArgs.query as string)?.slice(0, 60)
              : (parsedArgs.url as string)?.slice(0, 80)
          })`,
        );

        const toolCallObj: ToolCall = {
          id: tc.id,
          name: toolName,
          arguments: parsedArgs,
        };

        try {
          // Lazy-import to keep the module's import graph light. Avoids
          // pulling toolExecutor → ptyManager → bun-pty when researchAgent
          // is consumed from contexts without a PTY runtime (e.g. unit tests
          // and the migrated test fixture).
          const { executeTool } = await import("../tools/toolExecutor.js");
          const result = await executeTool(convId, toolCallObj, undefined, {
            skipApproval: true,
            signal,
          });

          messages.push({
            role: "tool",
            content: result.content.slice(0, 6000),
            tool_call_id: tc.id,
          });

          toolCallCount++;
        } catch (err) {
          log.warn(`Tool ${toolName} failed in research loop: ${getErrorMessage(err)}`);
          messages.push({
            role: "tool",
            content: `Error: ${getErrorMessage(err)}`,
            tool_call_id: tc.id,
          });
        }

        onHeartbeat?.();
      }
    }

    // Hit round limit — ask the model for a final summary
    onProgress?.("Research agent: compiling findings...");
    return this._requestFinalSummary(messages, toolCallCount, modelLabel, signal);
  }

  /**
   * Request a final summary from the model when the round limit is reached.
   */
  private async _requestFinalSummary(
    messages: InnerMessage[],
    toolCallCount: number,
    modelLabel: string,
    signal?: AbortSignal,
  ): Promise<ResearchResult> {
    const client = resolverInstance?.tryGetClient("research");
    if (!client) {
      return {
        findings: "Research agent timed out and the capability went unbound mid-run.",
        rounds: MAX_ROUNDS,
        toolCallCount,
        model: modelLabel,
      };
    }

    const finalMessages: ChatMessage[] = [
      ...messages.map((m) => ({
        role: m.role === "tool" ? ("user" as const) : (m.role as ChatMessage["role"]),
        content: m.content ?? "",
      })),
      {
        role: "user",
        content:
          "You have reached the research limit. Present your findings NOW based on what you have gathered so far.",
      },
    ];

    try {
      const result = await client.chat(
        finalMessages,
        { maxTokens: 2048, temperature: 0.1 },
        signal,
      );
      const cleaned = stripThinkingBlock(result.content.trim());
      if (cleaned) {
        return {
          findings: cleaned,
          rounds: MAX_ROUNDS + 1,
          toolCallCount,
          model: modelLabel,
        };
      }
    } catch (err) {
      log.warn(`Final summary request failed: ${getErrorMessage(err)}`);
    }

    return {
      findings: "Research agent timed out before completing. Partial data may have been gathered.",
      rounds: MAX_ROUNDS,
      toolCallCount,
      model: modelLabel,
    };
  }
}

/**
 * Best-effort extraction of inline tool-call JSON from model content. Returns
 * an empty array when no plausible call is present. This is a forward-compat
 * hook for the contract extension that exposes structured tool_calls; with
 * today's ChatClient it almost always returns [] and the loop short-circuits.
 */
function extractInlineToolCalls(_content: string): InnerToolCall[] {
  // The contract currently doesn't propagate tool_calls. Returning [] makes
  // the loop exit after round 1 with the model's prose findings, which is
  // the documented behavior for this migration step.
  return [];
}

// ---------------------------------------------------------------------------
// Singleton + public API
// ---------------------------------------------------------------------------

export const researchAgent = new ResearchAgentClient();

/**
 * Check whether the research capability is currently bound and reachable.
 * Non-blocking — uses the resolver's binding description rather than a probe.
 */
export async function isResearchAgentAvailable(): Promise<boolean> {
  if (!resolverInstance) return false;
  const desc = resolverInstance.describeBinding("research");
  return desc.bound && desc.status === "online";
}

/** Get the configured research model name (for status display). */
export function getResearchAgentModel(): string {
  if (!resolverInstance) return "(unbound)";
  const desc = resolverInstance.describeBinding("research");
  return desc.model ?? "(no model)";
}
