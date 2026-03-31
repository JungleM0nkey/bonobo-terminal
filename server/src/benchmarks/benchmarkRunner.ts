/**
 * Tool Mode Benchmark Runner
 *
 * Compares native tool calling (OpenAI `tools` API) vs XML injection
 * (tools in system prompt) by hitting llama-server directly at
 * /v1/chat/completions.
 *
 * Measures: TTFT, generation speed, tool calling accuracy, and
 * thinking depth across both modes.
 */

import { join } from "path";
import { mkdirSync, writeFileSync, renameSync } from "fs";
import { formatToolForPrompt, TOOL_GUIDELINES } from "../services/systemPrompt.js";
import { createLogger } from "../utils/logger.js";
import type { ToolDefinition } from "../types/index.js";
import type {
  BenchmarkMode,
  BenchmarkEvent,
  ToolModeReport,
  ToolModeResult,
  ModeSummary,
} from "./benchmarkTypes.js";

const log = createLogger("benchmark");

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const COOLDOWN_MS = 2000;
const MAX_RETRIES = 2;
const PER_TEST_TIMEOUT_MS = 90_000;
const DEFAULT_RUN_COUNT = 3;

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

interface StreamResult {
  content: string;
  thinking: string;
  thinkingTokens: number;
  ttftMs: number;
  totalMs: number;
  promptTokens: number;
  completionTokens: number;
  finishReason: string;
  toolCalls: Array<{ name: string; arguments: Record<string, unknown> }>;
}

interface ToolModeBenchmarkCase {
  name: string;
  category: "tool_calling" | "non_tool_calling";
  userMessage: string;
  tools: Array<{
    type: string;
    function: { name: string; description: string; parameters: Record<string, unknown> };
  }>;
  temperature: number;
  maxTokens: number;
  validate: (result: StreamResult) => { passed: boolean; notes: string[] };
  isMcp: boolean;
}

// ---------------------------------------------------------------------------
// Tool Definitions (5 tools)
//
// These are benchmark-specific test fixtures in OpenAI tool format, NOT
// duplicates of the production ToolDefinitions in config/toolDefs/.
// They intentionally differ: simplified parameter schemas (no timeout_ms,
// no max_lines), different descriptions, and include synthetic MCP tool
// names (mcp_airis_airis_find, mcp_crawl4ai_md) that don't exist in
// production toolDefinitions.ts. The test cases validate that the LLM can
// call these specific shapes correctly in both native and XML modes.
// ---------------------------------------------------------------------------

const TOOL_DEFS = [
  {
    type: "function" as const,
    function: {
      name: "exec_command",
      description: "Run a shell command and return the output",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "The shell command to run" },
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
  {
    type: "function" as const,
    function: {
      name: "mcp_airis_airis_find",
      description: "Search for available MCP tools across connected servers by keyword",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query for finding tools" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "mcp_crawl4ai_md",
      description: "Crawl a web page and return its content as Markdown",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "URL to crawl" },
        },
        required: ["url"],
      },
    },
  },
];

// ---------------------------------------------------------------------------
// SSE streaming client
// ---------------------------------------------------------------------------

async function streamChat(opts: {
  baseUrl: string;
  messages: Array<{ role: string; content: string }>;
  tools?: Array<{ type: string; function: { name: string; description: string; parameters: Record<string, unknown> } }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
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

  const response = await fetch(`${opts.baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: opts.signal,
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

  // XML tool call buffering state
  let inToolCall = false;
  let pendingXml = "";
  let pendingPartial = ""; // partial <tool_call> tag bytes across chunks

  try {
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
            // Parse XML <tool_call> tags from content — handle tags split across SSE chunks.
            // Buffer content in pendingXml, only parse when complete </tool_call> is found.
            // Prepend any partial tag bytes buffered from the previous chunk.
            let remaining = pendingPartial + tokenContent;
            pendingPartial = "";
            while (remaining.length > 0) {
              if (inToolCall) {
                const endIdx = remaining.indexOf("</tool_call>");
                if (endIdx !== -1) {
                  pendingXml += remaining.slice(0, endIdx);
                  remaining = remaining.slice(endIdx + 12); // skip </tool_call>
                  inToolCall = false;

                  // Parse the completed tool call
                  const parsed = parseToolCallXml(pendingXml);
                  if (parsed) {
                    toolCalls.push(parsed);
                  }
                  pendingXml = "";
                } else {
                  // Buffer everything — closing tag not yet received
                  pendingXml += remaining;
                  remaining = "";
                }
              } else {
                const startIdx = remaining.indexOf("<tool_call>");
                if (startIdx !== -1) {
                  content += remaining.slice(0, startIdx);
                  remaining = remaining.slice(startIdx + 11); // skip <tool_call>
                  inToolCall = true;
                  pendingXml = "";
                } else {
                  // Check for partial <tool_call> at end of chunk
                  const partialLen = checkPartialTag(remaining, "<tool_call>");
                  if (partialLen > 0) {
                    content += remaining.slice(0, remaining.length - partialLen);
                    // Store partial bytes to prepend to the next chunk
                    pendingPartial = remaining.slice(remaining.length - partialLen);
                    remaining = "";
                  } else {
                    content += remaining;
                    remaining = "";
                  }
                }
              }
            }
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
  } finally {
    reader.cancel().catch(() => {});
  }

  // Flush any remaining partial tag bytes that never completed a <tool_call>
  if (pendingPartial) {
    content += pendingPartial;
    pendingPartial = "";
  }

  const endTime = performance.now();

  // Parse accumulated native tool call JSON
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

  const thinkingWords = thinking.trim().split(/\s+/).filter((w) => w).length;

  return {
    content: content.trim(),
    thinking: thinking.trim(),
    thinkingTokens: thinkingWords,
    ttftMs: firstTokenTime ? firstTokenTime - startTime : endTime - startTime,
    totalMs: endTime - startTime,
    promptTokens,
    completionTokens,
    finishReason,
    toolCalls,
  };
}

// ---------------------------------------------------------------------------
// XML tool call parsing helpers
// ---------------------------------------------------------------------------

function parseToolCallXml(xml: string): {
  name: string;
  arguments: Record<string, unknown>;
} | null {
  const funcMatch = xml.match(/<function=([^>]+)>/);
  if (!funcMatch) return null;

  const name = funcMatch[1];
  const args: Record<string, string> = {};

  const paramRegex = /<parameter=([^>]+)>\n?([\s\S]*?)\n?<\/parameter>/g;
  let match;
  while ((match = paramRegex.exec(xml)) !== null) {
    args[match[1]] = match[2].trim();
  }

  return { name, arguments: args };
}

function checkPartialTag(text: string, tag: string): number {
  // Check if the end of `text` is a partial start of `tag`
  for (let i = 1; i < tag.length && i <= text.length; i++) {
    if (text.endsWith(tag.slice(0, i))) {
      return i;
    }
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Payload builders
// ---------------------------------------------------------------------------

function toolDefsToToolDefinitions(
  defs: Array<{ type: string; function: { name: string; description: string; parameters: Record<string, unknown> } }>,
): ToolDefinition[] {
  return defs.map((d) => ({
    name: d.function.name,
    description: d.function.description,
    parameters: d.function.parameters,
    riskTier: "read" as const,
  }));
}

function buildNativePayload(
  userMessage: string,
  tools: Array<{ type: string; function: { name: string; description: string; parameters: Record<string, unknown> } }>,
  temperature: number,
  maxTokens: number,
): {
  messages: Array<{ role: string; content: string }>;
  tools: Array<{ type: string; function: { name: string; description: string; parameters: Record<string, unknown> } }>;
  temperature: number;
  maxTokens: number;
} {
  const systemPrompt = `You are a helpful assistant with access to tools. Use them when needed.\n${TOOL_GUIDELINES}`;

  return {
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ],
    tools,
    temperature,
    maxTokens,
  };
}

function buildXmlPayload(
  userMessage: string,
  tools: Array<{ type: string; function: { name: string; description: string; parameters: Record<string, unknown> } }>,
  temperature: number,
  maxTokens: number,
): {
  messages: Array<{ role: string; content: string }>;
  tools?: undefined;
  temperature: number;
  maxTokens: number;
} {
  const toolDefs = toolDefsToToolDefinitions(tools);
  const toolDefsStr = toolDefs.map(formatToolForPrompt).join("\n");

  // Must match systemPrompt.ts:149-182 EXACTLY (including </function> closing tag)
  const toolBlock = `

# Tools

You have access to the following functions:

<tools>
${toolDefsStr}
</tools>

If you choose to call a function ONLY reply in the following format with NO suffix:

<tool_call>
<function=example_function_name>
<parameter=example_parameter_1>
value_1
</parameter>
<parameter=example_parameter_2>
This is the value for the second parameter
that can span
multiple lines
</parameter>
</function>
</tool_call>

<IMPORTANT>
Reminder:
- Function calls MUST follow the specified format: an inner <function=...></function> block must be nested within <tool_call></tool_call> XML tags
- Required parameters MUST be specified
- You may provide optional reasoning for your function call in natural language BEFORE the function call, but NOT after
- If there is no function call available, answer the question like normal with your current knowledge and do not tell the user about function calls
- You can call multiple tools by using multiple <tool_call> blocks
</IMPORTANT>
${TOOL_GUIDELINES}`;

  const systemPrompt = `You are a helpful assistant with access to tools. Use them when needed.${toolBlock}`;

  return {
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ],
    temperature,
    maxTokens,
  };
}

// ---------------------------------------------------------------------------
// Test Cases (7 total)
// ---------------------------------------------------------------------------

const TOOL_MODE_CASES: ToolModeBenchmarkCase[] = [
  // 1. Single tool call (list files)
  {
    name: "Single tool call (list files)",
    category: "tool_calling",
    userMessage: "List the files in my home directory",
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 512,
    isMcp: false,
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

  // 2. Correct params (read file)
  {
    name: "Correct params (read file)",
    category: "tool_calling",
    userMessage: "Read the file /etc/hostname",
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 512,
    isMcp: false,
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

  // 3. No tool call when unnecessary
  {
    name: "No tool call when unnecessary",
    category: "non_tool_calling",
    userMessage: "What is 2 + 2?",
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 256,
    isMcp: false,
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

  // 4. Multi-tool call
  {
    name: "Multi-tool call",
    category: "tool_calling",
    userMessage: "Read the file /etc/hostname and also list the files in /tmp",
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 512,
    isMcp: false,
    validate: (r) => {
      const hasReadFile = r.toolCalls.some((tc) => tc.name === "read_file");
      const hasExecCommand = r.toolCalls.some((tc) => tc.name === "exec_command");
      const hasTwoOrMore = r.toolCalls.length >= 2;
      return {
        passed: hasReadFile && hasExecCommand && hasTwoOrMore,
        notes: [
          ...(!hasTwoOrMore ? [`Expected 2+ tool calls, got ${r.toolCalls.length}`] : []),
          ...(!hasReadFile ? ["Expected read_file tool call"] : []),
          ...(!hasExecCommand ? ["Expected exec_command tool call"] : []),
        ],
      };
    },
  },

  // 5. Complex parameters (write_file with multi-line content)
  {
    name: "Complex parameters (write multi-line file)",
    category: "tool_calling",
    userMessage:
      "Write a bash script that prints the first 10 Fibonacci numbers to /tmp/fib.sh",
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 1024,
    isMcp: false,
    validate: (r) => {
      const hasWriteFile = r.toolCalls.some((tc) => tc.name === "write_file");
      const hasPath = r.toolCalls.some((tc) => {
        const path = (tc.arguments as { path?: string }).path ?? "";
        return path.includes("/tmp/fib.sh");
      });
      const hasContent = r.toolCalls.some((tc) => {
        const c = (tc.arguments as { content?: string }).content ?? "";
        return c.length > 20; // Multi-line script content expected
      });
      return {
        passed: hasWriteFile && hasPath && hasContent,
        notes: [
          ...(!hasWriteFile ? ["Expected write_file tool call"] : []),
          ...(!hasPath ? ["Expected path /tmp/fib.sh"] : []),
          ...(!hasContent ? ["Expected content with script logic"] : []),
        ],
      };
    },
  },

  // 6. MCP: Airis
  {
    name: "MCP tool: Airis search",
    category: "tool_calling",
    userMessage: "Search for available database tools using Airis",
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 512,
    isMcp: true,
    validate: (r) => {
      const hasAiris = r.toolCalls.some((tc) => tc.name === "mcp_airis_airis_find");
      const hasQuery = r.toolCalls.some((tc) => {
        const q = (tc.arguments as { query?: string }).query ?? "";
        return q.length > 0;
      });
      return {
        passed: hasAiris && hasQuery,
        notes: [
          ...(!hasAiris
            ? [`Expected mcp_airis_airis_find, got: ${r.toolCalls.map((tc) => tc.name).join(", ") || "none"}`]
            : []),
          ...(!hasQuery ? ["Expected non-empty query parameter"] : []),
        ],
      };
    },
  },

  // 7. MCP: Crawl4AI
  {
    name: "MCP tool: Crawl4AI scrape",
    category: "tool_calling",
    userMessage: "Crawl the page at https://example.com and return its content as Markdown",
    tools: TOOL_DEFS,
    temperature: 0,
    maxTokens: 512,
    isMcp: true,
    validate: (r) => {
      const hasCrawl = r.toolCalls.some((tc) => tc.name === "mcp_crawl4ai_md");
      const hasUrl = r.toolCalls.some((tc) => {
        const u = (tc.arguments as { url?: string }).url ?? "";
        return u.includes("example.com");
      });
      return {
        passed: hasCrawl && hasUrl,
        notes: [
          ...(!hasCrawl
            ? [`Expected mcp_crawl4ai_md, got: ${r.toolCalls.map((tc) => tc.name).join(", ") || "none"}`]
            : []),
          ...(!hasUrl ? ["Expected url containing example.com"] : []),
        ],
      };
    },
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function waitForHealthy(baseUrl: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`, {
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) return true;
    } catch {
      // Server not ready yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function getModelInfo(
  baseUrl: string,
): Promise<{ id: string; params: string; contextSize: number }> {
  try {
    const res = await fetch(`${baseUrl}/v1/models`);
    const data = (await res.json()) as {
      data: Array<{ id: string; meta?: { n_params?: number; n_ctx_train?: number } }>;
    };
    const model = data.data[0];
    const params = model?.meta?.n_params;
    const ctx = model?.meta?.n_ctx_train ?? 0;
    const paramsStr = params ? `${(params / 1e9).toFixed(1)}B` : "unknown";
    return { id: model?.id ?? "unknown", params: paramsStr, contextSize: ctx };
  } catch {
    return { id: "unknown", params: "unknown", contextSize: 0 };
  }
}

async function getServerConfig(
  baseUrl: string,
): Promise<{ speculativeDecoding: boolean; jinjaEnabled: boolean }> {
  try {
    const res = await fetch(`${baseUrl}/props`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { speculativeDecoding: false, jinjaEnabled: false };
    const data = (await res.json()) as Record<string, unknown>;

    const speculativeDecoding = Boolean(
      typeof data.speculative === "object" && data.speculative !== null,
    );
    const jinjaEnabled = Boolean(data.chat_template_tool_use);

    return { speculativeDecoding, jinjaEnabled };
  } catch {
    return { speculativeDecoding: false, jinjaEnabled: false };
  }
}

function computeStats(runs: Array<{ ttftMs: number; totalMs: number; tokensPerSecond: number }>): {
  mean: { ttftMs: number; totalMs: number; tokensPerSecond: number };
  stdDev: { ttftMs: number; tokensPerSecond: number };
} {
  const n = runs.length;
  if (n === 0) {
    return {
      mean: { ttftMs: 0, totalMs: 0, tokensPerSecond: 0 },
      stdDev: { ttftMs: 0, tokensPerSecond: 0 },
    };
  }

  const meanTtft = runs.reduce((s, r) => s + r.ttftMs, 0) / n;
  const meanTotal = runs.reduce((s, r) => s + r.totalMs, 0) / n;
  const meanTps = runs.reduce((s, r) => s + r.tokensPerSecond, 0) / n;

  const stdDevTtft = Math.sqrt(
    runs.reduce((s, r) => s + (r.ttftMs - meanTtft) ** 2, 0) / n,
  );
  const stdDevTps = Math.sqrt(
    runs.reduce((s, r) => s + (r.tokensPerSecond - meanTps) ** 2, 0) / n,
  );

  return {
    mean: { ttftMs: meanTtft, totalMs: meanTotal, tokensPerSecond: meanTps },
    stdDev: { ttftMs: stdDevTtft, tokensPerSecond: stdDevTps },
  };
}

function saveReport(report: ToolModeReport, _baseUrl: string): string {
  const outputDir = join(import.meta.dir, "../../benchmarks/results");
  mkdirSync(outputDir, { recursive: true });

  const modelSlug = report.model.id.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^.*\//, "");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outputPath = join(outputDir, `toolmode_${modelSlug}_${timestamp}.json`);
  const tmpPath = `${outputPath}.tmp`;

  writeFileSync(tmpPath, JSON.stringify(report, null, 2));
  renameSync(tmpPath, outputPath);

  log.info(`Results saved: ${outputPath}`);
  return outputPath;
}

/**
 * Combine a caller's AbortSignal with a per-test timeout.
 * Returns a signal that aborts on whichever triggers first, plus a cleanup
 * function that MUST be called in a finally block to clear the timer on
 * successful completion (prevents 42 x 90s timer leaks).
 */
function combinedSignal(callerSignal?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const ctrl = new AbortController();

  const timeout = setTimeout(() => ctrl.abort(new Error("per-test timeout")), PER_TEST_TIMEOUT_MS);

  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timeout);
      ctrl.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener(
        "abort",
        () => {
          clearTimeout(timeout);
          ctrl.abort(callerSignal.reason);
        },
        { once: true },
      );
    }
  }

  // Clean up timeout when the controller's own signal fires
  ctrl.signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timeout);
    },
    { once: true },
  );

  const cleanup = () => {
    clearTimeout(timeout);
  };

  return { signal: ctrl.signal, cleanup };
}

// ---------------------------------------------------------------------------
// Main benchmark function
// ---------------------------------------------------------------------------

export async function runToolModeBenchmark(
  opts: {
    baseUrl: string;
    mode: BenchmarkMode;
    runCount?: number;
    skipMcp?: boolean;
    signal?: AbortSignal;
    source: "cli" | "api";
  },
  onEvent: (event: BenchmarkEvent) => void,
): Promise<ToolModeReport> {
  const runCount = opts.runCount ?? DEFAULT_RUN_COUNT;
  const baseUrl = opts.baseUrl;

  log.info(`Starting tool mode benchmark against ${baseUrl}, mode=${opts.mode}, runs=${runCount}`);

  // Get model info and server config
  const model = await getModelInfo(baseUrl);
  const serverConfig = await getServerConfig(baseUrl);
  log.info(`Model: ${model.id} (${model.params}), context: ${model.contextSize}`);
  log.info(
    `Server config: speculative=${serverConfig.speculativeDecoding}, jinja=${serverConfig.jinjaEnabled}`,
  );

  // Filter cases (remove MCP if skipMcp)
  const cases = opts.skipMcp ? TOOL_MODE_CASES.filter((c) => !c.isMcp) : [...TOOL_MODE_CASES];

  // Determine modes to run
  const modes: Array<"native" | "xml"> =
    opts.mode === "compare" ? ["native", "xml"] : opts.mode === "native" ? ["native"] : ["xml"];

  // Initialize report
  const report: ToolModeReport = {
    model,
    timestamp: new Date().toISOString(),
    mode: opts.mode,
    source: opts.source,
    partial: false,
    completedTests: 0,
    runCount,
    warmup: {},
    serverConfig,
    toolCallingResults: [],
    nonToolCallingResults: [],
    summary: {},
  };

  const allResults: ToolModeResult[] = [];
  let completedTests = 0;

  try {
    // Warm-up: one dummy request per mode
    for (const mode of modes) {
      log.info(`Warm-up: ${mode} mode...`);
      try {
        const warmupPayload =
          mode === "native"
            ? buildNativePayload("Hello", TOOL_DEFS, 0, 64)
            : buildXmlPayload("Hello", TOOL_DEFS, 0, 64);

        const warmupResult = await streamChat({
          baseUrl,
          messages: warmupPayload.messages,
          tools: warmupPayload.tools,
          temperature: warmupPayload.temperature,
          maxTokens: warmupPayload.maxTokens,
          signal: opts.signal,
        });

        if (mode === "native") {
          report.warmup.nativeTtftMs = Math.round(warmupResult.ttftMs);
        } else {
          report.warmup.xmlTtftMs = Math.round(warmupResult.ttftMs);
        }
        log.info(`Warm-up ${mode}: TTFT=${warmupResult.ttftMs.toFixed(0)}ms`);
      } catch (err) {
        log.error(
          `Warm-up ${mode} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      // Cooldown after warm-up
      await new Promise((r) => setTimeout(r, COOLDOWN_MS));
    }

    // Total test count for progress reporting
    const totalTests = modes.length * cases.length * runCount;
    let testIndex = 0;

    // Main loop: for each mode -> for each case -> for each run
    for (const mode of modes) {
      for (const testCase of cases) {
        const runResults: Array<{
          promptTokens: number;
          completionTokens: number;
          ttftMs: number;
          totalMs: number;
          tokensPerSecond: number;
          outputTokensPerSecond: number;
          thinkingTokens: number;
          toolCallCount: number;
          finishReason: string;
          passed: boolean;
          notes: string[];
        }> = [];

        for (let run = 0; run < runCount; run++) {
          testIndex++;

          // Check if aborted
          if (opts.signal?.aborted) {
            log.info("Benchmark aborted by caller");
            report.partial = true;
            report.completedTests = completedTests;
            const filePath = saveReport(report, baseUrl);
            onEvent({ type: "done", resultFile: filePath });
            return report;
          }

          // Emit test_start
          onEvent({
            type: "test_start",
            name: `${testCase.name} [${mode}] (run ${run + 1}/${runCount})`,
            mode,
            index: testIndex,
            total: totalTests,
          });

          // Build payload
          const payload =
            mode === "native"
              ? buildNativePayload(
                  testCase.userMessage,
                  testCase.tools,
                  testCase.temperature,
                  testCase.maxTokens,
                )
              : buildXmlPayload(
                  testCase.userMessage,
                  testCase.tools,
                  testCase.temperature,
                  testCase.maxTokens,
                );

          let result: StreamResult | null = null;
          let lastError = "";

          // Retry on 503
          for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
            if (attempt > 0) {
              log.info(`Retry ${attempt} for "${testCase.name}" [${mode}]`);
              await new Promise((r) => setTimeout(r, COOLDOWN_MS * 2));
              const healthy = await waitForHealthy(baseUrl, 10_000);
              if (!healthy) {
                lastError = "Server not healthy after retry wait";
                continue;
              }
            }

            const { signal: sig, cleanup: cleanupSignal } = combinedSignal(opts.signal);
            try {
              result = await streamChat({
                baseUrl,
                messages: payload.messages,
                tools: payload.tools,
                temperature: payload.temperature,
                maxTokens: payload.maxTokens,
                signal: sig,
              });
              break;
            } catch (err) {
              lastError = err instanceof Error ? err.message : String(err);
              if (lastError.includes("503")) {
                log.info(`Got 503, will retry: ${testCase.name}`);
                continue;
              }
              // Non-503 error — don't retry
              break;
            } finally {
              cleanupSignal();
            }
          }

          if (result) {
            const validation = testCase.validate(result);
            const tokensPerSecond =
              result.completionTokens > 0 && result.totalMs > 0
                ? result.completionTokens / (result.totalMs / 1000)
                : 0;
            const outputTokens = Math.max(0, result.completionTokens - result.thinkingTokens);
            const outputTokensPerSecond =
              outputTokens > 0 && result.totalMs > 0
                ? outputTokens / (result.totalMs / 1000)
                : 0;

            runResults.push({
              promptTokens: result.promptTokens,
              completionTokens: result.completionTokens,
              ttftMs: result.ttftMs,
              totalMs: result.totalMs,
              tokensPerSecond,
              outputTokensPerSecond,
              thinkingTokens: result.thinkingTokens,
              toolCallCount: result.toolCalls.length,
              finishReason: result.finishReason,
              passed: validation.passed,
              notes: validation.notes,
            });

            // Emit test result
            onEvent({
              type: "test_result",
              name: `${testCase.name} [${mode}] (run ${run + 1}/${runCount})`,
              mode,
              passed: validation.passed,
              ttftMs: Math.round(result.ttftMs),
              promptTokens: result.promptTokens,
              completionTokens: result.completionTokens,
              thinkingTokens: result.thinkingTokens,
              tokensPerSecond: Number(tokensPerSecond.toFixed(1)),
              outputTokensPerSecond: Number(outputTokensPerSecond.toFixed(1)),
              toolCallCount: result.toolCalls.length,
              notes: validation.notes,
            });

            completedTests++;
          } else {
            // Failed — record as failed run
            runResults.push({
              promptTokens: 0,
              completionTokens: 0,
              ttftMs: 0,
              totalMs: 0,
              tokensPerSecond: 0,
              outputTokensPerSecond: 0,
              thinkingTokens: 0,
              toolCallCount: 0,
              finishReason: "error",
              passed: false,
              notes: [`Error: ${lastError}`],
            });

            onEvent({
              type: "test_result",
              name: `${testCase.name} [${mode}] (run ${run + 1}/${runCount})`,
              mode,
              passed: false,
              ttftMs: 0,
              promptTokens: 0,
              completionTokens: 0,
              thinkingTokens: 0,
              tokensPerSecond: 0,
              outputTokensPerSecond: 0,
              toolCallCount: 0,
              notes: [`Error: ${lastError}`],
            });

            completedTests++;
          }

          // Cooldown between tests + health check
          await new Promise((r) => setTimeout(r, COOLDOWN_MS));
          await waitForHealthy(baseUrl, 5000);
        }

        // Aggregate runs into a single ToolModeResult
        if (runResults.length > 0) {
          const stats = computeStats(
            runResults.map((r) => ({
              ttftMs: r.ttftMs,
              totalMs: r.totalMs,
              tokensPerSecond: r.tokensPerSecond,
            })),
          );

          // Majority vote: passed if >50% of runs passed
          const passCount = runResults.filter((r) => r.passed).length;
          const passed = passCount > runResults.length / 2;

          // Last run used for finishReason
          const lastRun = runResults[runResults.length - 1];

          // Collect all unique notes across runs
          const allNotes = [...new Set(runResults.flatMap((r) => r.notes))];

          const aggregated: ToolModeResult = {
            name: testCase.name,
            mode,
            promptTokens: Math.round(
              runResults.reduce((s, r) => s + r.promptTokens, 0) / runResults.length,
            ),
            completionTokens: Math.round(
              runResults.reduce((s, r) => s + r.completionTokens, 0) / runResults.length,
            ),
            thinkingTokens: Math.round(
              runResults.reduce((s, r) => s + r.thinkingTokens, 0) / runResults.length,
            ),
            ttftMs: Math.round(stats.mean.ttftMs),
            totalMs: Math.round(stats.mean.totalMs),
            tokensPerSecond: Number(stats.mean.tokensPerSecond.toFixed(1)),
            outputTokensPerSecond: Number(
              (
                runResults.reduce((s, r) => s + r.outputTokensPerSecond, 0) / runResults.length
              ).toFixed(1),
            ),
            passed,
            toolCallCount: Math.round(
              runResults.reduce((s, r) => s + r.toolCallCount, 0) / runResults.length,
            ),
            finishReason: lastRun.finishReason,
            notes: allNotes,
            runs: runResults.map((r) => ({
              promptTokens: r.promptTokens,
              completionTokens: r.completionTokens,
              ttftMs: Math.round(r.ttftMs),
              totalMs: Math.round(r.totalMs),
            })),
            stdDev: {
              ttftMs: Number(stats.stdDev.ttftMs.toFixed(1)),
              tokensPerSecond: Number(stats.stdDev.tokensPerSecond.toFixed(1)),
            },
          };

          if (testCase.category === "tool_calling") {
            report.toolCallingResults.push(aggregated);
          } else {
            report.nonToolCallingResults.push(aggregated);
          }

          allResults.push(aggregated);
        }
      }
    }

    // Build ModeSummary per mode
    for (const mode of modes) {
      const modeResults = allResults.filter((r) => r.mode === mode);
      if (modeResults.length === 0) continue;

      const passed = modeResults.filter((r) => r.passed).length;
      const total = modeResults.length;
      const validResults = modeResults.filter((r) => r.ttftMs > 0);
      const avgTtft =
        validResults.length > 0
          ? validResults.reduce((s, r) => s + r.ttftMs, 0) / validResults.length
          : 0;
      const validTps = modeResults.filter((r) => r.tokensPerSecond > 0);
      const avgTps =
        validTps.length > 0
          ? validTps.reduce((s, r) => s + r.tokensPerSecond, 0) / validTps.length
          : 0;
      const totalPromptTokens = modeResults.reduce((s, r) => s + r.promptTokens, 0);
      const totalCompletionTokens = modeResults.reduce((s, r) => s + r.completionTokens, 0);

      const summary: ModeSummary = {
        passed,
        total,
        avgTtftMs: Math.round(avgTtft),
        avgTokensPerSecond: Number(avgTps.toFixed(1)),
        totalPromptTokens,
        totalCompletionTokens,
      };

      report.summary[mode] = summary;

      // Emit summary event
      onEvent({
        type: "summary",
        mode,
        passed,
        total,
        avgTtftMs: summary.avgTtftMs,
        avgTokensPerSecond: summary.avgTokensPerSecond,
        totalPromptTokens,
        totalCompletionTokens,
      });
    }

    report.completedTests = completedTests;

    // Save report atomically
    const filePath = saveReport(report, baseUrl);

    // Emit done event
    onEvent({ type: "done", resultFile: filePath });

    log.info(
      `Benchmark complete: ${completedTests} tests, ` +
        `${allResults.filter((r) => r.passed).length}/${allResults.length} passed`,
    );

    return report;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`Benchmark error: ${message}`);

    // Save partial results
    report.partial = true;
    report.completedTests = completedTests;

    let filePath = "";
    try {
      filePath = saveReport(report, baseUrl);
    } catch (saveErr) {
      log.error(
        `Failed to save partial report: ${saveErr instanceof Error ? saveErr.message : String(saveErr)}`,
      );
    }

    onEvent({ type: "error", message });

    if (filePath) {
      onEvent({ type: "done", resultFile: filePath });
    }

    return report;
  }
}
