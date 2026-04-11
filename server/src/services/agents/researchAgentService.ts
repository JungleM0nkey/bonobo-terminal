/**
 * researchAgentService.ts — Sub-agent for delegated web research.
 *
 * Runs a small tool-calling model (Qwen3 1.7B on local Ollama, CPU) that
 * autonomously executes search→scrape loops and returns grounded findings.
 * The main conversation model calls `delegate_research`, this service runs
 * the sub-loop, and returns prose findings with inline source citations.
 *
 * Fallback chain:
 * 1. Local Ollama research model (CPU, ~200ms/round)
 * 2. melmbox Ollama Qwen3 8B (GPU, ~1s/round)
 * 3. null (caller falls back to main model doing its own research)
 *
 * Follows the same RemoteServiceClient + multi-round pattern as visionAgent.ts.
 */

import { RemoteServiceClient } from "../../utils/RemoteServiceClient.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { stripThinkingBlock } from "../../utils/stripThinking.js";
import { createLogger } from "../../utils/logger.js";
import { executeTool } from "../tools/toolExecutor.js";
import { MELMBOX_HOST } from "../../config/networkRegistry.js";
import type { ToolCall } from "../../types/index.js";

const log = createLogger("research-agent");

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const LOCAL_OLLAMA_URL =
  process.env.RESEARCH_AGENT_URL ?? `http://localhost:${process.env.LOCAL_OLLAMA_PORT ?? 11434}`;
const RESEARCH_MODEL =
  process.env.RESEARCH_AGENT_MODEL ?? "qwen3:1.7b";

const MELMBOX_OLLAMA_URL =
  process.env.RESEARCH_AGENT_MELMBOX_URL ?? `http://${MELMBOX_HOST}:11434`;
const MELMBOX_RESEARCH_MODEL =
  process.env.RESEARCH_AGENT_MELMBOX_MODEL ?? "qwen3:8b-q4_K_M";

/** Max rounds the research sub-loop can execute. */
const MAX_ROUNDS = 6;
/** Total timeout for the entire research delegation (ms). */
const TOTAL_TIMEOUT_MS = 90_000;
/** Per-round inference timeout for the research model (ms). */
const ROUND_TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------
// Tool definitions for the research agent (minimal — only what it needs)
// ---------------------------------------------------------------------------

const RESEARCH_AGENT_TOOLS = [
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
// Response types
// ---------------------------------------------------------------------------

interface OllamaToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

interface OllamaChatResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: OllamaToolCall[];
    };
    finish_reason?: string;
  }>;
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

class ResearchAgentClient extends RemoteServiceClient {
  constructor() {
    super({
      name: "ResearchAgent",
      baseUrl: LOCAL_OLLAMA_URL,
      timeoutMs: ROUND_TIMEOUT_MS,
    });
  }

  /**
   * Run a research sub-loop: the small model autonomously searches and scrapes
   * until it has enough data, then returns prose findings.
   *
   * @param query The research question
   * @param depth How many pages to scrape (quick=2, standard=5, deep=8)
   * @param convId Conversation ID for tool execution context
   * @param onProgress Optional callback for SSE progress events
   * @param signal Optional AbortSignal for cancellation
   * @returns Research findings or null if all endpoints fail
   */
  async research(
    query: string,
    depth: "quick" | "standard" | "deep",
    convId: string,
    onProgress?: (status: string) => void,
    signal?: AbortSignal,
    onHeartbeat?: () => void,
  ): Promise<ResearchResult | null> {
    // Try local Ollama first, then melmbox
    const localResult = await this.tryResearchLoop(
      LOCAL_OLLAMA_URL,
      RESEARCH_MODEL,
      query,
      depth,
      convId,
      onProgress,
      signal,
      onHeartbeat,
    );
    if (localResult) return localResult;

    const melmboxResult = await this.tryResearchLoop(
      MELMBOX_OLLAMA_URL,
      MELMBOX_RESEARCH_MODEL,
      query,
      depth,
      convId,
      onProgress,
      signal,
      onHeartbeat,
    );
    if (melmboxResult) return melmboxResult;

    log.warn("All research agent endpoints failed");
    return null;
  }

  /**
   * Execute the multi-round research loop against a specific Ollama endpoint.
   */
  private async tryResearchLoop(
    baseUrl: string,
    model: string,
    query: string,
    depth: "quick" | "standard" | "deep",
    convId: string,
    onProgress?: (status: string) => void,
    signal?: AbortSignal,
    onHeartbeat?: () => void,
  ): Promise<ResearchResult | null> {
    // Check if the model is available
    if (!(await this.isModelAvailable(baseUrl, model))) {
      return null;
    }

    const systemPrompt = buildResearchSystemPrompt(depth);
    const messages: Array<{ role: string; content?: string | null; tool_calls?: OllamaToolCall[]; tool_call_id?: string }> = [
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

      // Call the research model
      let response: OllamaChatResponse;
      try {
        const res = await fetch(`${baseUrl}/v1/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            messages,
            tools: RESEARCH_AGENT_TOOLS,
            temperature: 0.1,
            max_tokens: 2048,
            stream: false,
          }),
          signal: signal ?? AbortSignal.timeout(ROUND_TIMEOUT_MS),
        });

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          log.warn(`Research model error ${res.status} (${model}): ${errText.slice(0, 200)}`);
          return null;
        }

        response = (await res.json()) as OllamaChatResponse;
      } catch (err) {
        log.warn(`Research model request failed (round ${round + 1}): ${getErrorMessage(err)}`);
        return null;
      }

      const choice = response.choices?.[0];
      const assistantMsg = choice?.message;

      if (!assistantMsg) {
        log.warn("Research model returned empty response");
        return null;
      }

      // Check for tool calls
      const toolCalls = assistantMsg.tool_calls;

      if (!toolCalls || toolCalls.length === 0) {
        // Model is done — extract findings from its content
        const rawContent = assistantMsg.content?.trim() ?? "";
        const cleaned = stripThinkingBlock(rawContent);

        if (!cleaned) {
          log.warn("Research model returned empty final response");
          // Try to extract from accumulated context
          return {
            findings: "Research agent completed but produced no output.",
            rounds: round + 1,
            toolCallCount,
            model,
          };
        }

        log.info(`Research complete: ${round + 1} rounds, ${toolCallCount} tool calls, ${cleaned.length} chars`);
        return {
          findings: cleaned,
          rounds: round + 1,
          toolCallCount,
          model,
        };
      }

      // Append assistant message with tool calls
      messages.push({
        role: "assistant",
        content: assistantMsg.content,
        tool_calls: toolCalls,
      });

      // Execute tool calls
      for (const tc of toolCalls) {
        let parsedArgs: Record<string, unknown>;
        try {
          parsedArgs = typeof tc.function.arguments === "string"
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
        onProgress?.(`Research agent: ${toolName}(${toolName === "internet_search" ? (parsedArgs.query as string)?.slice(0, 60) : (parsedArgs.url as string)?.slice(0, 80)})`);

        // Execute the tool directly, skip approval (both are read-tier)
        const toolCallObj: ToolCall = {
          id: tc.id,
          name: toolName,
          arguments: parsedArgs,
        };

        try {
          const result = await executeTool(convId, toolCallObj, undefined, {
            skipApproval: true,
            signal,
          });

          messages.push({
            role: "tool",
            content: result.content.slice(0, 6000), // Cap at tool result limit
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

        // Keep health monitor alive between tool calls
        onHeartbeat?.();
      }
    }

    // Hit round limit — ask the model for a final summary
    onProgress?.("Research agent: compiling findings...");
    return this._requestFinalSummary(baseUrl, model, messages, toolCallCount, signal);
  }

  /**
   * Probe whether a model is available at the given Ollama endpoint.
   */
  async isModelAvailable(baseUrl: string, model: string): Promise<boolean> {
    try {
      const res = await fetch(`${baseUrl}/api/show`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: model }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        log.info(`Model ${model} not available at ${baseUrl}`);
        return false;
      }
      return true;
    } catch (err) {
      log.info(`Cannot reach ${baseUrl}: ${getErrorMessage(err)}`);
      return false;
    }
  }

  /**
   * Request a final summary from the model when the round limit is reached.
   * Appends a forcing prompt and calls the model without tools to get prose output.
   */
  private async _requestFinalSummary(
    baseUrl: string,
    model: string,
    messages: Array<{ role: string; content?: string | null; tool_calls?: OllamaToolCall[]; tool_call_id?: string }>,
    toolCallCount: number,
    signal?: AbortSignal,
  ): Promise<ResearchResult> {
    messages.push({
      role: "user",
      content: "You have reached the research limit. Present your findings NOW based on what you have gathered so far.",
    });

    try {
      const finalRes = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.1,
          max_tokens: 2048,
          stream: false,
          // No tools — force text output
        }),
        signal: signal ?? AbortSignal.timeout(ROUND_TIMEOUT_MS),
      });

      if (finalRes.ok) {
        const data = (await finalRes.json()) as OllamaChatResponse;
        const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
        const cleaned = stripThinkingBlock(raw);
        if (cleaned) {
          return {
            findings: cleaned,
            rounds: MAX_ROUNDS + 1,
            toolCallCount,
            model,
          };
        }
      }
    } catch (err) {
      log.warn(`Final summary request failed: ${getErrorMessage(err)}`);
    }

    // Last resort: return what we have
    return {
      findings: "Research agent timed out before completing. Partial data may have been gathered.",
      rounds: MAX_ROUNDS,
      toolCallCount,
      model,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton + public API
// ---------------------------------------------------------------------------

export const researchAgent = new ResearchAgentClient();

/**
 * Check whether the research agent model is available.
 * Quick probe — doesn't block startup.
 */
export async function isResearchAgentAvailable(): Promise<boolean> {
  return (
    await researchAgent.isModelAvailable(LOCAL_OLLAMA_URL, RESEARCH_MODEL) ||
    await researchAgent.isModelAvailable(MELMBOX_OLLAMA_URL, MELMBOX_RESEARCH_MODEL)
  );
}

/** Get the configured research model name (for status display). */
export function getResearchAgentModel(): string {
  return RESEARCH_MODEL;
}
