/**
 * Research Delegation Benchmark
 *
 * 3-arm comparison:
 *   A: "Current"  — Qwen3-8B, 10 rounds, 6K tool result limit, aging
 *   B: "Subagent" — AgentCPM-Explore 4B, 30 rounds, 8K limit, no aging
 *   C: "Control"  — Qwen3-8B, 30 rounds, 8K limit, no aging
 *
 * Tests whether delegating research to a smaller specialized model
 * with more rounds produces better results than the current system.
 *
 * Usage:
 *   cd server && bun run src/benchmarks/research-benchmark.ts
 *
 * Prerequisites:
 *   - Local Ollama with: maternion/AgentCPM-Explore:4b, qwen3:8b-q4_K_M
 *   - Melmbox Ollama with qwen3:8b-q4_K_M (for judging)
 *   - SearXNG MCP on raidbox:3000
 *   - Crawl4AI on melmbox:11235
 */

import { writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { stripThinkingBlock } from "../utils/stripThinking.js";
import { createLogger } from "../utils/logger.js";
const log = createLogger("research-bench");

// ---------------------------------------------------------------------------
// Configuration
//
// Phase G: benchmarks no longer rely on baked-in MELMBOX_HOST / RAIDBOX_HOST
// constants. Set SEARXNG_MCP and CRAWL4AI_URL explicitly when running, e.g.:
//   SEARXNG_MCP=http://raidbox:3000/mcp \
//   CRAWL4AI_URL=http://melmbox:11235 \
//   bun run server/src/benchmarks/research-benchmark.ts
// ---------------------------------------------------------------------------

const LOCAL_OLLAMA = process.env.LOCAL_OLLAMA ?? "http://localhost:11434";
const SEARXNG_MCP_RAW = process.env.SEARXNG_MCP;
const CRAWL4AI_URL_RAW = process.env.CRAWL4AI_URL;
if (!SEARXNG_MCP_RAW || !CRAWL4AI_URL_RAW) {
  throw new Error(
    "research-benchmark requires SEARXNG_MCP and CRAWL4AI_URL env vars " +
    "(post-Phase-G — no hardcoded fallbacks).",
  );
}
const SEARXNG_MCP: string = SEARXNG_MCP_RAW;
const CRAWL4AI_URL: string = CRAWL4AI_URL_RAW;

const QWEN_MODEL = "qwen3:8b-q4_K_M";
const AGENT_MODEL = "maternion/AgentCPM-Explore:4b";

const RESULTS_DIR = join(import.meta.dir, "../../../benchmark-results");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ResearchQuestion {
  id: string;
  question: string;
  groundTruth: string;
  category: "factual" | "multi-source" | "temporal" | "technical" | "obscure";
}

interface ArmConfig {
  id: string;
  label: string;
  model: string;
  ollamaUrl: string;
  maxRounds: number;
  toolResultLimit: number;
  ageResults: boolean;
  /** Prepend /no_think to system prompt (needed for Qwen3 to avoid wasting tokens). */
  noThink: boolean;
}

interface ToolCallRecord {
  round: number;
  tool: string;
  args: Record<string, unknown>;
  resultChars: number;
  latencyMs: number;
}

interface ArmResult {
  armId: string;
  questionId: string;
  answer: string;
  toolCalls: ToolCallRecord[];
  totalRounds: number;
  totalLatencyMs: number;
  totalTokens: number;
  uniqueUrls: Set<string>;
  uniqueQueries: Set<string>;
  error?: string;
}

interface JudgeScore {
  accuracy: number;    // 0-4
  completeness: number; // 0-3
  sourceQuality: number; // 0-2
  coherence: number;    // 0-1
  total: number;        // 0-10
  reasoning: string;
}

// ---------------------------------------------------------------------------
// Research Questions
// ---------------------------------------------------------------------------

const QUESTIONS: ResearchQuestion[] = [
  {
    id: "higgs-mass",
    question: "What is the mass of the Higgs boson in GeV/c² according to the latest particle physics measurements?",
    groundTruth: "The combined measurement from ATLAS and CMS at the LHC gives the Higgs boson mass as approximately 125.11 GeV/c² (ATLAS: 125.11, CMS: 125.08). The current world average is around 125.20 ± 0.11 GeV/c².",
    category: "factual",
  },
  {
    id: "gpu-efficiency",
    question: "Compare the energy efficiency of NVIDIA H100 vs H200 vs B200 GPUs for LLM inference. What are their TDP values and how do they compare in performance per watt?",
    groundTruth: "H100 SXM: 700W TDP, H200 SXM: 700W TDP (same power, ~1.5-1.9x faster due to HBM3e), B200: 1000W TDP (~2.5-3x H100 perf). H200 is most efficient per-watt for inference. B200 offers best absolute throughput but higher power.",
    category: "multi-source",
  },
  {
    id: "ai-acquisitions",
    question: "What were the 3 largest acquisitions in the AI industry in 2025 by deal value? Include the acquiring company, target, and deal amount.",
    groundTruth: "Major 2025 AI deals include: Alphabet/Google acquiring Wiz for ~$32B, Databricks raised $15.3B (not acquisition but largest AI raise), AMD acquiring ZT Systems for ~$4.9B. The exact top 3 depends on what counts as 'AI industry' vs adjacent tech.",
    category: "temporal",
  },
  {
    id: "gemini-context",
    question: "What is the maximum context length of Google's Gemini 2.5 Pro model, and what architecture does it use?",
    groundTruth: "Gemini 2.5 Pro has a 1 million token context window (with 2M available in preview). It uses a Mixture of Experts (MoE) architecture, a 'thinking model' with built-in reasoning.",
    category: "technical",
  },
  {
    id: "searxng-lang",
    question: "What programming language is the SearXNG metasearch engine primarily written in, and what open-source license does it use?",
    groundTruth: "SearXNG is written in Python and licensed under AGPL-3.0 (GNU Affero General Public License v3.0).",
    category: "obscure",
  },
];

// ---------------------------------------------------------------------------
// Arm Configurations
// ---------------------------------------------------------------------------

const ARMS: ArmConfig[] = [
  {
    id: "current",
    label: "A: Current System (Qwen3-8B, 10 rounds, 6K limit)",
    model: QWEN_MODEL,
    ollamaUrl: LOCAL_OLLAMA,
    maxRounds: 10,
    toolResultLimit: 6000,
    ageResults: true,
    noThink: true,
  },
  {
    id: "subagent",
    label: "B: Subagent (AgentCPM-Explore 4B, 30 rounds, 8K limit)",
    model: AGENT_MODEL,
    ollamaUrl: LOCAL_OLLAMA,
    maxRounds: 30,
    toolResultLimit: 8000,
    ageResults: false,
    noThink: false,
  },
  {
    id: "control",
    label: "C: Control (Qwen3-8B, 30 rounds, 8K limit)",
    model: QWEN_MODEL,
    ollamaUrl: LOCAL_OLLAMA,
    maxRounds: 30,
    toolResultLimit: 8000,
    ageResults: false,
    noThink: true,
  },
];

// ---------------------------------------------------------------------------
// SearXNG MCP Client (streamable-http)
// ---------------------------------------------------------------------------

class SearXNGClient {
  private sessionId: string | null = null;
  private nextId = 1;

  async init(): Promise<boolean> {
    try {
      const res = await fetch(SEARXNG_MCP, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: this.nextId++, method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "research-bench", version: "1.0" },
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      this.sessionId = res.headers.get("mcp-session-id");
      // Consume the SSE response
      await res.text();

      // Send initialized notification
      if (this.sessionId) {
        await fetch(SEARXNG_MCP, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "mcp-session-id": this.sessionId,
          },
          body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
          signal: AbortSignal.timeout(5_000),
        });
      }
      return !!this.sessionId;
    } catch (err) {
      log.error(`SearXNG init failed: ${err}`);
      return false;
    }
  }

  async search(query: string): Promise<string> {
    if (!this.sessionId) throw new Error("SearXNG not initialized");
    const res = await fetch(SEARXNG_MCP, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "mcp-session-id": this.sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0", id: this.nextId++, method: "tools/call",
        params: { name: "searxng_web_search", arguments: { query } },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const body = await res.text();
    // Parse SSE: find the data: line with the result
    for (const line of body.split("\n")) {
      if (line.startsWith("data:")) {
        try {
          const data = JSON.parse(line.slice(5).trim());
          const content = data?.result?.content;
          if (Array.isArray(content) && content[0]?.text) {
            return content[0].text;
          }
        } catch { /* skip malformed lines */ }
      }
    }
    return "No results found.";
  }
}

// ---------------------------------------------------------------------------
// Crawl4AI Direct Client
// ---------------------------------------------------------------------------

async function scrapeUrl(url: string, maxChars: number): Promise<string> {
  try {
    const res = await fetch(`${CRAWL4AI_URL}/crawl`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls: [url], priority: 10 }),
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await res.json()) as { success: boolean; results?: Array<{ markdown?: string; cleaned_html?: string }> };
    if (data.success && data.results?.[0]) {
      const md = data.results[0].markdown ?? data.results[0].cleaned_html ?? "";
      return md.slice(0, maxChars);
    }
    return `Error: Could not scrape ${url}`;
  } catch (err) {
    return `Error scraping ${url}: ${err}`;
  }
}

// ---------------------------------------------------------------------------
// Tool Result Aging (simulates current system's toolResultAger)
// ---------------------------------------------------------------------------

function ageToolResult(content: string): string {
  if (content.length < 1750) return content;
  const head = content.slice(0, 875);
  const tail = content.slice(-875);
  return `${head}\n[... omitted ...]\n${tail}`;
}

// ---------------------------------------------------------------------------
// ReAct Loop Engine
// ---------------------------------------------------------------------------

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

const RESEARCH_TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "search",
      description: "Search the internet for information. Returns titles, URLs, and snippets.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "Search query" } },
        required: ["query"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "visit_url",
      description: "Read the content of a URL as markdown text.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "URL to read" } },
        required: ["url"],
      },
    },
  },
];

async function runReactLoop(
  question: string,
  arm: ArmConfig,
  searxng: SearXNGClient,
): Promise<ArmResult> {
  const t0 = Date.now();
  const toolCalls: ToolCallRecord[] = [];
  const uniqueUrls = new Set<string>();
  const uniqueQueries = new Set<string>();
  let totalTokens = 0;

  const systemPrompt = [
    arm.noThink ? "/no_think" : "",
    "You are a research assistant. Your job is to answer the user's question accurately using the search and visit_url tools.",
    "Strategy: search first to find relevant sources, then visit_url to read the most promising results.",
    "When you have enough information to answer confidently, provide your final answer WITHOUT calling any more tools.",
    "Be thorough but efficient. Cite your sources.",
  ].filter(Boolean).join("\n");

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: question },
  ];

  let round = 0;
  let finalAnswer = "";

  const nudgeRound = Math.floor(arm.maxRounds * 0.6); // Nudge at 60% of budget

  while (round < arm.maxRounds) {
    round++;

    // Inject wrap-up nudge when approaching budget
    if (round === nudgeRound) {
      messages.push({
        role: "user",
        content: "[System] You are running low on rounds. Start synthesizing your findings into a final answer. If you need one more search, do it now, then answer.",
      });
    }

    // Force synthesis on last round
    if (round === arm.maxRounds) {
      messages.push({
        role: "user",
        content: "[System] This is your final round. You MUST provide your answer now based on what you have gathered. Do NOT call any more tools. Write your answer.",
      });
    }

    // Age old tool results if configured
    if (arm.ageResults && round > 2) {
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        if (m.role === "tool" && typeof m.content === "string" && m.content.length > 1750) {
          // Only age results that have been "seen" (followed by assistant message)
          const hasFollowingAssistant = messages.slice(i + 1).some((m2) => m2.role === "assistant");
          if (hasFollowingAssistant) {
            messages[i] = { ...m, content: "[Aged] " + ageToolResult(m.content) };
          }
        }
      }
    }

    // Call LLM — on final round, omit tools to force text answer
    const isLastRound = round === arm.maxRounds;
    let response: Response;
    try {
      const body: Record<string, unknown> = {
        model: arm.model,
        messages,
        max_tokens: 2048,
        temperature: 0.1,
        stream: false,
      };
      if (!isLastRound) {
        body.tools = RESEARCH_TOOLS;
      }
      response = await fetch(`${arm.ollamaUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      return makeResult(arm.id, question, `Error: LLM request failed in round ${round}: ${err}`,
        toolCalls, round, t0, totalTokens, uniqueUrls, uniqueQueries);
    }

    const data = (await response.json()) as {
      choices: Array<{
        message: { content?: string; tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }> };
        finish_reason: string;
      }>;
      usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
    };

    const msg = data.choices[0]?.message;
    const usage = data.usage;
    if (usage) totalTokens += usage.total_tokens;

    // If model produced tool calls, execute them
    if (msg?.tool_calls && msg.tool_calls.length > 0) {
      // Add assistant message with tool calls
      messages.push({
        role: "assistant",
        content: msg.content ?? null,
        tool_calls: msg.tool_calls.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: { name: tc.function.name, arguments: tc.function.arguments },
        })),
      });

      // Execute each tool call
      for (const tc of msg.tool_calls) {
        const toolStart = Date.now();
        let args: Record<string, unknown>;
        try {
          args = JSON.parse(tc.function.arguments);
        } catch {
          args = {};
        }

        let result: string;
        if (tc.function.name === "search") {
          const query = String(args.query ?? "");
          uniqueQueries.add(query);
          try {
            result = await searxng.search(query);
          } catch (err) {
            result = `Search error: ${err}`;
          }
        } else if (tc.function.name === "visit_url") {
          const url = String(args.url ?? "");
          uniqueUrls.add(url);
          result = await scrapeUrl(url, arm.toolResultLimit);
        } else {
          result = `Unknown tool: ${tc.function.name}`;
        }

        // Truncate to limit
        if (result.length > arm.toolResultLimit) {
          result = result.slice(0, arm.toolResultLimit) + "\n[... truncated ...]";
        }

        const toolLatency = Date.now() - toolStart;
        toolCalls.push({
          round,
          tool: tc.function.name,
          args,
          resultChars: result.length,
          latencyMs: toolLatency,
        });

        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: result,
        });
      }
      continue; // Next round
    }

    // No tool calls — model is giving its final answer
    const rawContent = msg?.content ?? "";
    finalAnswer = stripThinkingBlock(rawContent);
    break;
  }

  // If we exhausted rounds without a final answer, use last content
  if (!finalAnswer) {
    const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant" && m.content);
    finalAnswer = lastAssistant?.content
      ? stripThinkingBlock(lastAssistant.content)
      : "(No answer produced — exhausted round budget)";
  }

  return makeResult(arm.id, question, finalAnswer, toolCalls, round, t0, totalTokens, uniqueUrls, uniqueQueries);
}

function makeResult(
  armId: string, question: string, answer: string,
  toolCalls: ToolCallRecord[], rounds: number, startTime: number,
  totalTokens: number, uniqueUrls: Set<string>, uniqueQueries: Set<string>,
): ArmResult {
  return {
    armId,
    questionId: QUESTIONS.find((q) => q.question === question)?.id ?? "unknown",
    answer,
    toolCalls,
    totalRounds: rounds,
    totalLatencyMs: Date.now() - startTime,
    totalTokens,
    uniqueUrls,
    uniqueQueries,
  };
}

// ---------------------------------------------------------------------------
// LLM-as-Judge
// ---------------------------------------------------------------------------

async function judgeAnswer(
  question: string,
  groundTruth: string,
  answer: string,
): Promise<JudgeScore> {
  const prompt = `/no_think
You are an impartial judge evaluating a research assistant's answer.

QUESTION: ${question}

GROUND TRUTH (reference answer): ${groundTruth}

ASSISTANT'S ANSWER: ${answer}

Score the answer on these criteria:
- accuracy (0-4): Are the core facts correct compared to ground truth?
- completeness (0-3): Does it answer all parts of the question?
- source_quality (0-2): Does it reference or cite real sources?
- coherence (0-1): Is the answer well-organized and clear?

Respond in this exact JSON format only, no other text:
{"accuracy": N, "completeness": N, "source_quality": N, "coherence": N, "reasoning": "brief explanation"}`;

  try {
    // Use local Ollama for judging — melmbox Qwen3-8B is too slow (CPU, ~8 t/s)
    const res = await fetch(`${LOCAL_OLLAMA}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: QWEN_MODEL,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 500,
        temperature: 0.1,
        stream: false,
      }),
      signal: AbortSignal.timeout(60_000),
    });

    const data = (await res.json()) as {
      choices: Array<{ message: { content?: string } }>;
    };

    const raw = stripThinkingBlock(data.choices[0]?.message?.content ?? "");
    // Extract JSON from response (may have surrounding text)
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as {
        accuracy: number;
        completeness: number;
        source_quality: number;
        coherence: number;
        reasoning: string;
      };
      return {
        accuracy: Math.min(4, Math.max(0, parsed.accuracy)),
        completeness: Math.min(3, Math.max(0, parsed.completeness)),
        sourceQuality: Math.min(2, Math.max(0, parsed.source_quality)),
        coherence: Math.min(1, Math.max(0, parsed.coherence)),
        total: parsed.accuracy + parsed.completeness + parsed.source_quality + parsed.coherence,
        reasoning: parsed.reasoning ?? "",
      };
    }
  } catch (err) {
    log.error(`Judge failed: ${err}`);
  }

  return { accuracy: 0, completeness: 0, sourceQuality: 0, coherence: 0, total: 0, reasoning: "Judge failed" };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log("=== Research Delegation Benchmark ===\n");

  // Initialize SearXNG
  const searxng = new SearXNGClient();
  const searxOk = await searxng.init();
  if (!searxOk) {
    console.error("Failed to initialize SearXNG MCP. Aborting.");
    process.exit(1);
  }
  console.log("SearXNG MCP initialized\n");

  // Verify models are available
  for (const model of [QWEN_MODEL, AGENT_MODEL]) {
    try {
      const res = await fetch(`${LOCAL_OLLAMA}/api/show`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: model }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      console.log(`  Model ready: ${model}`);
    } catch (err) {
      console.error(`Model not available: ${model} — ${err}`);
      process.exit(1);
    }
  }
  console.log();

  // Run benchmark
  const allResults: Array<{
    questionId: string;
    question: string;
    groundTruth: string;
    arms: Array<{
      armId: string;
      label: string;
      answer: string;
      score: JudgeScore;
      metrics: {
        rounds: number;
        latencyMs: number;
        totalTokens: number;
        toolCalls: number;
        searches: number;
        scrapes: number;
        uniqueUrls: number;
        uniqueQueries: number;
        avgToolLatencyMs: number;
      };
      toolLog: ToolCallRecord[];
    }>;
  }> = [];

  for (const q of QUESTIONS) {
    console.log(`\n--- Question: ${q.id} (${q.category}) ---`);
    console.log(`  "${q.question}"\n`);

    const questionResults: typeof allResults[0]["arms"] = [];

    for (const arm of ARMS) {
      // Re-init SearXNG session per arm to avoid session pollution
      await searxng.init();

      console.log(`  Running ${arm.label}...`);
      const result = await runReactLoop(q.question, arm, searxng);

      const searches = result.toolCalls.filter((tc) => tc.tool === "search").length;
      const scrapes = result.toolCalls.filter((tc) => tc.tool === "visit_url").length;
      const avgToolLatency = result.toolCalls.length > 0
        ? result.toolCalls.reduce((s, tc) => s + tc.latencyMs, 0) / result.toolCalls.length
        : 0;

      console.log(`    Rounds: ${result.totalRounds}, Tools: ${result.toolCalls.length} (${searches}S/${scrapes}V), ` +
        `Time: ${(result.totalLatencyMs / 1000).toFixed(1)}s, Tokens: ${result.totalTokens}`);
      console.log(`    Answer preview: ${result.answer.slice(0, 120).replace(/\n/g, " ")}...`);

      // Judge
      console.log(`    Judging...`);
      const score = await judgeAnswer(q.question, q.groundTruth, result.answer);
      console.log(`    Score: ${score.total}/10 (acc=${score.accuracy} comp=${score.completeness} src=${score.sourceQuality} coh=${score.coherence})`);

      questionResults.push({
        armId: arm.id,
        label: arm.label,
        answer: result.answer,
        score,
        metrics: {
          rounds: result.totalRounds,
          latencyMs: result.totalLatencyMs,
          totalTokens: result.totalTokens,
          toolCalls: result.toolCalls.length,
          searches,
          scrapes,
          uniqueUrls: result.uniqueUrls.size,
          uniqueQueries: result.uniqueQueries.size,
          avgToolLatencyMs: Math.round(avgToolLatency),
        },
        toolLog: result.toolCalls,
      });
    }

    allResults.push({
      questionId: q.id,
      question: q.question,
      groundTruth: q.groundTruth,
      arms: questionResults,
    });
  }

  // ---------------------------------------------------------------------------
  // Summary
  // ---------------------------------------------------------------------------

  console.log("\n\n=== SUMMARY ===\n");

  // Aggregate scores per arm
  const armScores: Record<string, { total: number; count: number; latency: number; tokens: number; tools: number }> = {};
  for (const arm of ARMS) {
    armScores[arm.id] = { total: 0, count: 0, latency: 0, tokens: 0, tools: 0 };
  }

  for (const q of allResults) {
    for (const a of q.arms) {
      armScores[a.armId].total += a.score.total;
      armScores[a.armId].count++;
      armScores[a.armId].latency += a.metrics.latencyMs;
      armScores[a.armId].tokens += a.metrics.totalTokens;
      armScores[a.armId].tools += a.metrics.toolCalls;
    }
  }

  console.log("Arm                                           Avg Score  Total Time  Tokens  Tool Calls");
  console.log("-".repeat(95));
  for (const arm of ARMS) {
    const s = armScores[arm.id];
    const avg = s.count > 0 ? (s.total / s.count).toFixed(1) : "N/A";
    const time = (s.latency / 1000).toFixed(0);
    console.log(`${arm.label.padEnd(46)} ${String(avg).padStart(5)}/10  ${String(time).padStart(8)}s  ${String(s.tokens).padStart(6)}  ${String(s.tools).padStart(6)}`);
  }

  // Per-question breakdown
  console.log("\nPer-Question Scores:");
  console.log("Question".padEnd(20) + ARMS.map((a) => a.id.padStart(12)).join(""));
  console.log("-".repeat(20 + ARMS.length * 12));
  for (const q of allResults) {
    const scores = q.arms.map((a) => String(a.score.total).padStart(12));
    console.log(q.questionId.padEnd(20) + scores.join(""));
  }

  // Key comparisons
  console.log("\nKey Comparisons:");
  const avgA = armScores["current"].total / armScores["current"].count;
  const avgB = armScores["subagent"].total / armScores["subagent"].count;
  const avgC = armScores["control"].total / armScores["control"].count;
  console.log(`  A vs B (current vs subagent):  ${avgA.toFixed(1)} vs ${avgB.toFixed(1)} (${avgB > avgA ? "subagent wins" : avgA > avgB ? "current wins" : "tie"})`);
  console.log(`  A vs C (round budget effect):  ${avgA.toFixed(1)} vs ${avgC.toFixed(1)} (${avgC > avgA ? "more rounds helps" : "round budget not the bottleneck"})`);
  console.log(`  B vs C (model specialization): ${avgB.toFixed(1)} vs ${avgC.toFixed(1)} (${avgB >= avgC ? "4B specialist competitive" : "8B generalist better"})`);

  const speedupBA = armScores["current"].latency / armScores["subagent"].latency;
  console.log(`  Speed: subagent is ${speedupBA.toFixed(1)}x ${speedupBA > 1 ? "faster" : "slower"} than current`);

  // Save results
  mkdirSync(RESULTS_DIR, { recursive: true });
  const outPath = join(RESULTS_DIR, `research-benchmark-${Date.now()}.json`);

  // Convert Sets to arrays for JSON serialization
  const serializable = {
    timestamp: new Date().toISOString(),
    config: {
      arms: ARMS.map(({ id, label, model, maxRounds, toolResultLimit, ageResults }) =>
        ({ id, label, model, maxRounds, toolResultLimit, ageResults })),
      questions: QUESTIONS.length,
      searxng: SEARXNG_MCP,
      crawl4ai: CRAWL4AI_URL,
    },
    summary: {
      armAverages: Object.fromEntries(
        ARMS.map((arm) => [arm.id, {
          avgScore: armScores[arm.id].total / armScores[arm.id].count,
          totalLatencyMs: armScores[arm.id].latency,
          totalTokens: armScores[arm.id].tokens,
          totalToolCalls: armScores[arm.id].tools,
        }]),
      ),
    },
    results: allResults,
  };

  writeFileSync(outPath, JSON.stringify(serializable, null, 2));
  console.log(`\nResults saved to: ${outPath}`);
}

main().catch((err) => {
  console.error("Benchmark failed:", err);
  process.exit(1);
});
