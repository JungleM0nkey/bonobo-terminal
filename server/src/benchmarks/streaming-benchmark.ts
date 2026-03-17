#!/usr/bin/env bun
/**
 * Chat streaming E2E benchmark — tests against the currently running ik_llama.cpp server.
 *
 * Measures: time-to-first-token (TTFT), generation speed (t/s), response quality,
 * tool calling accuracy, and thinking depth. Run against each model to compare.
 *
 * Usage:
 *   bun run src/benchmarks/streaming-benchmark.ts [--base-url http://localhost:8080]
 *
 * To compare models:
 *   1. Start 9B:  run benchmark → results saved to benchmarks/results/
 *   2. Swap 35B:  run benchmark → results saved alongside
 *   3. Review the comparison report
 */

const LLM_BASE_URL = process.argv.find((a) => a.startsWith("--base-url="))?.split("=")[1]
  ?? process.env.LLM_BASE_URL
  ?? "http://localhost:8080";

/** Cooldown between tests to let single-slot servers recover (ms). */
const COOLDOWN_MS = 500;
/** Max retries per test if server errors out. */
const MAX_RETRIES = 2;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface SSEChunk {
  id?: string;
  object?: string;
  choices?: Array<{
    index: number;
    delta: {
      role?: string;
      content?: string;
      reasoning_content?: string;
      tool_calls?: unknown[];
    };
    finish_reason: string | null;
  }>;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

interface BenchmarkResult {
  name: string;
  category: string;
  ttftMs: number;
  totalMs: number;
  promptTokens: number;
  completionTokens: number;
  tokensPerSecond: number;
  thinkingTokens: number;
  contentLength: number;
  responsePreview: string;
  passed: boolean;
  notes: string[];
}

interface StreamResult {
  content: string;
  thinking: string;
  ttftMs: number;
  totalMs: number;
  promptTokens: number;
  completionTokens: number;
  finishReason: string;
  toolCalls: Array<{ name: string; arguments: Record<string, unknown> }>;
}

// ---------------------------------------------------------------------------
// SSE streaming client
// ---------------------------------------------------------------------------

async function streamChat(opts: {
  messages: Array<{ role: string; content: string }>;
  tools?: Array<{ type: string; function: { name: string; description: string; parameters: Record<string, unknown> } }>;
  temperature?: number;
  maxTokens?: number;
}): Promise<StreamResult> {
  const body: Record<string, unknown> = {
    messages: opts.messages,
    model: "default",
    stream: true,
    stream_options: { include_usage: true },
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 2048,
  };
  if (opts.tools?.length) {
    body.tools = opts.tools;
  }

  const startTime = performance.now();
  let firstTokenTime = 0;

  const response = await fetch(`${LLM_BASE_URL}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`LLM error ${response.status}: ${text.slice(0, 200)}`);
  }

  if (!response.body) throw new Error("No response body");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let partial = "";
  let content = "";
  let thinking = "";
  let inThinking = false;
  let finishReason = "";
  let promptTokens = 0;
  let completionTokens = 0;
  const toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const text = partial + decoder.decode(value, { stream: true });
    const lines = text.split("\n");
    partial = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6).trim();
      if (data === "[DONE]") continue;

      let chunk: SSEChunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }

      if (chunk.usage) {
        promptTokens = chunk.usage.prompt_tokens;
        completionTokens = chunk.usage.completion_tokens;
      }

      const choice = chunk.choices?.[0];
      if (!choice) continue;

      // Handle structured reasoning_content (--reasoning-format deepseek)
      if (choice.delta?.reasoning_content) {
        if (!firstTokenTime) firstTokenTime = performance.now();
        thinking += choice.delta.reasoning_content;
      }

      if (choice.delta?.content) {
        if (!firstTokenTime) firstTokenTime = performance.now();

        let tokenContent = choice.delta.content;

        // Parse thinking blocks (fallback for models without --reasoning-format)
        if (tokenContent.includes("<think>")) {
          inThinking = true;
          tokenContent = tokenContent.replace("<think>", "");
        }
        if (tokenContent.includes("</think>")) {
          inThinking = false;
          const parts = tokenContent.split("</think>");
          thinking += parts[0];
          tokenContent = parts.slice(1).join("");
        }

        if (inThinking) {
          thinking += tokenContent;
        } else {
          content += tokenContent;
        }
      }

      // Handle native tool_calls
      if (choice.delta?.tool_calls) {
        if (!firstTokenTime) firstTokenTime = performance.now();
        for (const tc of choice.delta.tool_calls as Array<{
          index: number;
          id?: string;
          function?: { name?: string; arguments?: string };
        }>) {
          const idx = tc.index;
          while (toolCalls.length <= idx) {
            toolCalls.push({ name: "", arguments: {} });
          }
          if (tc.function?.name) toolCalls[idx].name = tc.function.name;
          if (tc.function?.arguments) {
            // Accumulate JSON args
            const existing = JSON.stringify(toolCalls[idx].arguments);
            if (existing === "{}") {
              toolCalls[idx].arguments = { _raw: tc.function.arguments };
            } else {
              const raw = (toolCalls[idx].arguments as { _raw?: string })._raw ?? "";
              toolCalls[idx].arguments = { _raw: raw + tc.function.arguments };
            }
          }
        }
      }

      if (choice.finish_reason) {
        finishReason = choice.finish_reason;
      }
    }
  }

  const endTime = performance.now();

  // Parse accumulated tool call JSON
  for (const tc of toolCalls) {
    const raw = (tc.arguments as { _raw?: string })._raw;
    if (raw) {
      try {
        tc.arguments = JSON.parse(raw);
      } catch {
        tc.arguments = { _raw: raw };
      }
    }
  }

  return {
    content: content.trim(),
    thinking: thinking.trim(),
    ttftMs: firstTokenTime ? firstTokenTime - startTime : endTime - startTime,
    totalMs: endTime - startTime,
    promptTokens,
    completionTokens,
    finishReason,
    toolCalls,
  };
}

// ---------------------------------------------------------------------------
// Benchmark prompts
// ---------------------------------------------------------------------------

interface BenchmarkCase {
  name: string;
  category: "simple" | "reasoning" | "code" | "tool_calling" | "context" | "instruction";
  messages: Array<{ role: string; content: string }>;
  tools?: Array<{ type: string; function: { name: string; description: string; parameters: Record<string, unknown> } }>;
  temperature?: number;
  maxTokens?: number;
  validate: (result: StreamResult) => { passed: boolean; notes: string[] };
}

const TOOL_DEFS = [
  {
    type: "function" as const,
    function: {
      name: "exec_command",
      description: "Execute a shell command and return the output",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "The shell command to execute" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "read_file",
      description: "Read the contents of a file at the given path",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Absolute file path to read" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "write_file",
      description: "Write content to a file at the given path",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Absolute file path to write" },
          content: { type: "string", description: "Content to write to the file" },
        },
        required: ["path", "content"],
      },
    },
  },
];

const BENCHMARKS: BenchmarkCase[] = [
  // --- Simple ---
  {
    name: "Simple greeting",
    category: "simple",
    messages: [{ role: "user", content: "Hello! What are you?" }],
    temperature: 0.3,
    maxTokens: 256,
    validate: (r) => ({
      passed: r.content.length > 10 && r.finishReason === "stop",
      notes: r.content.length <= 10 ? ["Response too short"] : [],
    }),
  },
  {
    name: "Factual question",
    category: "simple",
    messages: [{ role: "user", content: "What is the capital of France? Answer in one word." }],
    temperature: 0,
    maxTokens: 64,
    validate: (r) => ({
      passed: r.content.toLowerCase().includes("paris"),
      notes: !r.content.toLowerCase().includes("paris") ? [`Expected "Paris", got: "${r.content.slice(0, 80)}"`] : [],
    }),
  },

  // --- Reasoning ---
  {
    name: "Math word problem",
    category: "reasoning",
    messages: [{
      role: "user",
      content: "A store sells apples for $2 each and oranges for $3 each. If I buy 5 apples and 3 oranges, how much do I spend total? Show your work briefly.",
    }],
    temperature: 0,
    maxTokens: 512,
    validate: (r) => {
      const has19 = r.content.includes("19") || r.thinking.includes("19");
      return {
        passed: has19,
        notes: !has19 ? ["Expected $19 in answer"] : [],
      };
    },
  },
  {
    name: "Logic puzzle",
    category: "reasoning",
    messages: [{
      role: "user",
      content: "If all roses are flowers, and some flowers fade quickly, can we conclude that some roses fade quickly? Explain your reasoning briefly.",
    }],
    temperature: 0.3,
    maxTokens: 512,
    validate: (r) => {
      const text = (r.content + " " + r.thinking).toLowerCase();
      const recognizesInvalid = text.includes("no") || text.includes("cannot") || text.includes("not necessarily") || text.includes("invalid") || text.includes("doesn't follow") || text.includes("does not follow");
      return {
        passed: recognizesInvalid && r.content.length > 30,
        notes: !recognizesInvalid ? ["Should recognize the syllogism is invalid (affirming the consequent)"] : [],
      };
    },
  },
  {
    name: "Multi-step reasoning",
    category: "reasoning",
    messages: [{
      role: "user",
      content: "I have a 3-gallon jug and a 5-gallon jug. How do I measure exactly 4 gallons of water? Be concise.",
    }],
    temperature: 0,
    maxTokens: 1024,
    validate: (r) => {
      const text = (r.content + " " + r.thinking).toLowerCase();
      const hasSteps = text.includes("fill") && (text.includes("pour") || text.includes("empty") || text.includes("transfer"));
      return {
        passed: hasSteps && r.content.length > 50,
        notes: !hasSteps ? ["Expected step-by-step water jug solution"] : [],
      };
    },
  },

  // --- Code ---
  {
    name: "Code generation (TypeScript)",
    category: "code",
    messages: [{
      role: "user",
      content: "Write a TypeScript function `isPalindrome(s: string): boolean` that checks if a string is a palindrome, ignoring case and non-alphanumeric characters. Only output the function, no explanation.",
    }],
    temperature: 0,
    maxTokens: 512,
    validate: (r) => {
      const hasFunc = r.content.includes("isPalindrome") && r.content.includes("boolean");
      const hasLogic = r.content.includes("toLowerCase") || r.content.includes("replace") || r.content.includes("reverse");
      return {
        passed: hasFunc && hasLogic,
        notes: [
          ...(!hasFunc ? ["Missing function signature"] : []),
          ...(!hasLogic ? ["Missing core logic (toLowerCase/replace/reverse)"] : []),
        ],
      };
    },
  },
  {
    name: "Bug finding",
    category: "code",
    messages: [{
      role: "user",
      content: `Find the bug in this code and explain it briefly:
\`\`\`javascript
function findMax(arr) {
  let max = 0;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;
}
\`\`\``,
    }],
    temperature: 0,
    maxTokens: 512,
    validate: (r) => {
      const text = (r.content + " " + r.thinking).toLowerCase();
      const findsBug = text.includes("negative") || text.includes("initial") || text.includes("-infinity") || text.includes("arr[0]");
      return {
        passed: findsBug,
        notes: !findsBug ? ["Should identify the bug: max initialized to 0 fails for all-negative arrays"] : [],
      };
    },
  },

  // --- Tool Calling ---
  {
    name: "Single tool call (list files)",
    category: "tool_calling",
    messages: [
      { role: "system", content: "You are a helpful assistant with access to tools. Use them when needed." },
      { role: "user", content: "List the files in my home directory" },
    ],
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 512,
    validate: (r) => {
      const hasToolCall = r.toolCalls.length > 0;
      const correctTool = r.toolCalls.some((tc) => tc.name === "exec_command");
      const hasLsCommand = r.toolCalls.some((tc) => {
        const cmd = (tc.arguments as { command?: string }).command ?? "";
        return cmd.includes("ls");
      });
      return {
        passed: hasToolCall && correctTool && hasLsCommand,
        notes: [
          ...(!hasToolCall ? ["No tool call made"] : []),
          ...(!correctTool ? [`Wrong tool: ${r.toolCalls.map((tc) => tc.name).join(", ")}`] : []),
          ...(!hasLsCommand ? ["Expected ls command in arguments"] : []),
        ],
      };
    },
  },
  {
    name: "Tool call with correct params (read file)",
    category: "tool_calling",
    messages: [
      { role: "system", content: "You are a helpful assistant with access to tools. Use them when needed." },
      { role: "user", content: "Read the file /etc/hostname" },
    ],
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 512,
    validate: (r) => {
      const hasReadFile = r.toolCalls.some((tc) => tc.name === "read_file");
      const hasCorrectPath = r.toolCalls.some((tc) => {
        const path = (tc.arguments as { path?: string }).path ?? "";
        return path.includes("/etc/hostname");
      });
      return {
        passed: hasReadFile && hasCorrectPath,
        notes: [
          ...(!hasReadFile ? ["Expected read_file tool call"] : []),
          ...(!hasCorrectPath ? [`Wrong path: ${JSON.stringify(r.toolCalls[0]?.arguments)}`] : []),
        ],
      };
    },
  },
  {
    name: "No tool call when unnecessary",
    category: "tool_calling",
    messages: [
      { role: "system", content: "You are a helpful assistant with access to tools. Only use tools when you need real system information." },
      { role: "user", content: "What is 2 + 2?" },
    ],
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 256,
    validate: (r) => {
      const noToolCall = r.toolCalls.length === 0;
      const has4 = r.content.includes("4");
      return {
        passed: noToolCall && has4,
        notes: [
          ...(!noToolCall ? [`Unnecessary tool call: ${r.toolCalls.map((tc) => tc.name).join(", ")}`] : []),
          ...(!has4 ? ["Expected answer to contain 4"] : []),
        ],
      };
    },
  },

  // --- Instruction following ---
  {
    name: "Format constraint (JSON output)",
    category: "instruction",
    messages: [{
      role: "user",
      content: 'List 3 programming languages with their year of creation. Output ONLY valid JSON, no markdown, no explanation. Format: [{"name": "...", "year": ...}]',
    }],
    temperature: 0,
    maxTokens: 256,
    validate: (r) => {
      // Strip markdown code fences if present
      let jsonStr = r.content.trim();
      if (jsonStr.startsWith("```")) {
        jsonStr = jsonStr.replace(/^```\w*\n?/, "").replace(/\n?```$/, "").trim();
      }
      let parsed: unknown[] | null = null;
      try {
        parsed = JSON.parse(jsonStr);
      } catch { /* ignore */ }

      const isArray = Array.isArray(parsed);
      const has3 = isArray && parsed!.length === 3;
      const hasFields = isArray && parsed!.every((item: unknown) => {
        const obj = item as Record<string, unknown>;
        return typeof obj.name === "string" && typeof obj.year === "number";
      });

      return {
        passed: isArray && has3 && hasFields,
        notes: [
          ...(!isArray ? ["Output is not valid JSON array"] : []),
          ...(isArray && !has3 ? [`Expected 3 items, got ${parsed!.length}`] : []),
          ...(isArray && !hasFields ? ["Items missing name/year fields"] : []),
        ],
      };
    },
  },
  {
    name: "Length constraint",
    category: "instruction",
    messages: [{
      role: "user",
      content: "Explain what Docker is in exactly 2 sentences. No more, no less.",
    }],
    temperature: 0.3,
    maxTokens: 256,
    validate: (r) => {
      // Count sentences (rough: split on .!? followed by space or end)
      const sentences = r.content.split(/[.!?]+\s*/).filter((s) => s.trim().length > 5);
      const approx2 = sentences.length >= 2 && sentences.length <= 3;
      return {
        passed: approx2 && r.content.length > 30,
        notes: !approx2 ? [`Expected ~2 sentences, counted ${sentences.length}`] : [],
      };
    },
  },

  // --- Context handling ---
  {
    name: "Multi-turn context retention",
    category: "context",
    messages: [
      { role: "user", content: "My name is Alex and I work as a data engineer." },
      { role: "assistant", content: "Nice to meet you, Alex! Data engineering is a great field." },
      { role: "user", content: "What is my name and what do I do?" },
    ],
    temperature: 0,
    maxTokens: 128,
    validate: (r) => {
      const hasName = r.content.toLowerCase().includes("alex");
      const hasJob = r.content.toLowerCase().includes("data engineer");
      return {
        passed: hasName && hasJob,
        notes: [
          ...(!hasName ? ["Failed to recall name 'Alex'"] : []),
          ...(!hasJob ? ["Failed to recall job 'data engineer'"] : []),
        ],
      };
    },
  },
];

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function formatMs(ms: number): string {
  return ms < 1000 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(2)}s`;
}

async function getModelInfo(): Promise<{ id: string; params: string; contextSize: number }> {
  try {
    const res = await fetch(`${LLM_BASE_URL}/v1/models`);
    const data = await res.json() as { data: Array<{ id: string; meta?: { n_params?: number; n_ctx_train?: number } }> };
    const model = data.data[0];
    const params = model?.meta?.n_params;
    const ctx = model?.meta?.n_ctx_train ?? 0;
    const paramsStr = params ? `${(params / 1e9).toFixed(1)}B` : "unknown";
    return { id: model?.id ?? "unknown", params: paramsStr, contextSize: ctx };
  } catch {
    return { id: "unknown", params: "unknown", contextSize: 0 };
  }
}

async function runBenchmarks(): Promise<void> {
  console.log("=".repeat(80));
  console.log("  Chat Streaming E2E Benchmark");
  console.log("=".repeat(80));
  console.log(`  Target: ${LLM_BASE_URL}`);

  const model = await getModelInfo();
  console.log(`  Model:  ${model.id}`);
  console.log(`  Params: ${model.params}`);
  console.log(`  Context: ${model.contextSize.toLocaleString()} tokens`);
  console.log(`  Time:   ${new Date().toISOString()}`);
  console.log("=".repeat(80));
  console.log();

  const results: BenchmarkResult[] = [];
  const categories = [...new Set(BENCHMARKS.map((b) => b.category))];

  for (const category of categories) {
    const cases = BENCHMARKS.filter((b) => b.category === category);
    console.log(`\n--- ${category.toUpperCase()} (${cases.length} tests) ---\n`);

    for (const bench of cases) {
      process.stdout.write(`  ${bench.name}... `);

      let lastError: string = "";
      let succeeded = false;

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        if (attempt > 0) {
          process.stdout.write(`(retry ${attempt}) `);
          // Wait longer on retry — server may need time to recover
          await new Promise((r) => setTimeout(r, COOLDOWN_MS * 3));
        }

        try {
          const result = await streamChat({
            messages: bench.messages,
            tools: bench.tools,
            temperature: bench.temperature,
            maxTokens: bench.maxTokens,
          });

          const validation = bench.validate(result);
          const tokensPerSecond = result.completionTokens > 0 && result.totalMs > 0
            ? (result.completionTokens / (result.totalMs / 1000))
            : 0;

          const thinkingWords = result.thinking.split(/\s+/).filter((w) => w).length;

          const benchResult: BenchmarkResult = {
            name: bench.name,
            category: bench.category,
            ttftMs: result.ttftMs,
            totalMs: result.totalMs,
            promptTokens: result.promptTokens,
            completionTokens: result.completionTokens,
            tokensPerSecond,
            thinkingTokens: thinkingWords,
            contentLength: result.content.length,
            responsePreview: result.content.slice(0, 120).replace(/\n/g, " "),
            passed: validation.passed,
            notes: validation.notes,
          };

          results.push(benchResult);

          const status = validation.passed ? "PASS" : "FAIL";
          const statusColor = validation.passed ? "\x1b[32m" : "\x1b[31m";
          console.log(
            `${statusColor}${status}\x1b[0m  TTFT: ${formatMs(result.ttftMs)}  Total: ${formatMs(result.totalMs)}  ` +
            `${tokensPerSecond.toFixed(1)} t/s  (${result.promptTokens}→${result.completionTokens} tokens)` +
            (thinkingWords > 0 ? `  thinking: ${thinkingWords} words` : "")
          );

          if (validation.notes.length > 0) {
            for (const note of validation.notes) {
              console.log(`    \x1b[33m→ ${note}\x1b[0m`);
            }
          }

          if (result.toolCalls.length > 0) {
            for (const tc of result.toolCalls) {
              console.log(`    \x1b[36m⚡ tool: ${tc.name}(${JSON.stringify(tc.arguments).slice(0, 80)})\x1b[0m`);
            }
          }

          succeeded = true;
          break;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }

      if (!succeeded) {
        console.log(`\x1b[31mERROR\x1b[0m  ${lastError}`);
        results.push({
          name: bench.name,
          category: bench.category,
          ttftMs: 0,
          totalMs: 0,
          promptTokens: 0,
          completionTokens: 0,
          tokensPerSecond: 0,
          thinkingTokens: 0,
          contentLength: 0,
          responsePreview: `ERROR: ${lastError}`,
          passed: false,
          notes: [`Error: ${lastError}`],
        });
      }

      // Cooldown between tests to let single-slot server recover
      await new Promise((r) => setTimeout(r, COOLDOWN_MS));
    }
  }

  // --- Summary ---
  console.log("\n" + "=".repeat(80));
  console.log("  SUMMARY");
  console.log("=".repeat(80));

  const passed = results.filter((r) => r.passed).length;
  const total = results.length;
  const avgTtft = results.filter((r) => r.ttftMs > 0).reduce((s, r) => s + r.ttftMs, 0) / results.filter((r) => r.ttftMs > 0).length;
  const avgTps = results.filter((r) => r.tokensPerSecond > 0).reduce((s, r) => s + r.tokensPerSecond, 0) / results.filter((r) => r.tokensPerSecond > 0).length;
  const avgThinking = results.filter((r) => r.thinkingTokens > 0).reduce((s, r) => s + r.thinkingTokens, 0) / Math.max(1, results.filter((r) => r.thinkingTokens > 0).length);
  const totalPromptTokens = results.reduce((s, r) => s + r.promptTokens, 0);
  const totalCompletionTokens = results.reduce((s, r) => s + r.completionTokens, 0);

  console.log(`  Model:              ${model.id}`);
  console.log(`  Tests passed:       ${passed}/${total} (${((passed / total) * 100).toFixed(0)}%)`);
  console.log(`  Avg TTFT:           ${formatMs(avgTtft)}`);
  console.log(`  Avg generation:     ${avgTps.toFixed(1)} t/s`);
  console.log(`  Avg thinking depth: ${avgThinking.toFixed(0)} words`);
  console.log(`  Total tokens used:  ${totalPromptTokens} prompt + ${totalCompletionTokens} completion`);
  console.log();

  // Per-category breakdown
  for (const category of categories) {
    const catResults = results.filter((r) => r.category === category);
    const catPassed = catResults.filter((r) => r.passed).length;
    const catAvgTps = catResults.filter((r) => r.tokensPerSecond > 0).reduce((s, r) => s + r.tokensPerSecond, 0) / Math.max(1, catResults.filter((r) => r.tokensPerSecond > 0).length);
    const catAvgTtft = catResults.filter((r) => r.ttftMs > 0).reduce((s, r) => s + r.ttftMs, 0) / Math.max(1, catResults.filter((r) => r.ttftMs > 0).length);
    console.log(`  ${category.padEnd(16)} ${catPassed}/${catResults.length} passed  avg ${catAvgTps.toFixed(1)} t/s  TTFT ${formatMs(catAvgTtft)}`);
  }

  console.log("=".repeat(80));

  // Save results to JSON for later comparison
  const outputDir = new URL("../../benchmarks/results", import.meta.url).pathname;
  const fs = await import("fs");
  fs.mkdirSync(outputDir, { recursive: true });

  const modelSlug = model.id.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^.*\//, "");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outputPath = `${outputDir}/${modelSlug}_${timestamp}.json`;

  const report = {
    model,
    timestamp: new Date().toISOString(),
    summary: {
      passed,
      total,
      avgTtftMs: Math.round(avgTtft),
      avgTokensPerSecond: Number(avgTps.toFixed(1)),
      avgThinkingWords: Math.round(avgThinking),
      totalPromptTokens,
      totalCompletionTokens,
    },
    results,
  };

  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
  console.log(`\n  Results saved: ${outputPath}`);

  // Check if there are previous results for comparison
  const existingFiles = fs.readdirSync(outputDir).filter((f: string) => f.endsWith(".json")).sort();
  if (existingFiles.length > 1) {
    console.log(`\n  Found ${existingFiles.length} benchmark results for comparison.`);
    console.log("  Run: bun run src/benchmarks/compare-results.ts");
  }

  // Exit with non-zero if any tests failed
  if (passed < total) {
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

runBenchmarks().catch((err) => {
  console.error("Benchmark failed:", err);
  process.exit(2);
});
