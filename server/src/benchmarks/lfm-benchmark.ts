/**
 * LFM2.5-350M vs Current System Benchmark
 *
 * Compares three subsystems:
 *   1. Tool Routing: regex keyword matching vs LFM2-350M semantic routing
 *   2. Summarization: Qwen3-8B (melmbox) vs LFM2-350M
 *   3. Latency: end-to-end timing for each operation
 *
 * Usage:
 *   cd server && bun run src/benchmarks/lfm-benchmark.ts
 *
 * Prerequisites:
 *   - Ollama on melmbox with sam860/LFM2:350m pulled
 *   - Qwen3-8B already available on melmbox (existing summarizer)
 */

import { selectToolsWithMeta } from "../services/tools/toolRouter.js";
import { stripThinkingBlock } from "../utils/stripThinking.js";
import { createLogger } from "../utils/logger.js";
const log = createLogger("lfm-bench");

// ---------------------------------------------------------------------------
// Configuration
//
// Phase G: set MELMBOX_OLLAMA explicitly, e.g.
//   MELMBOX_OLLAMA=http://melmbox:11434 bun run server/src/benchmarks/lfm-benchmark.ts
// ---------------------------------------------------------------------------

const MELMBOX_OLLAMA = process.env.MELMBOX_OLLAMA;
if (!MELMBOX_OLLAMA) {
  throw new Error(
    "lfm-benchmark requires MELMBOX_OLLAMA env var " +
    "(post-Phase-G — no hardcoded fallback).",
  );
}
const LFM_MODEL = process.env.LFM_MODEL ?? "sam860/LFM2:350m";
const SUMMARIZER_MODEL = process.env.SUMMARIZER_MODEL ?? "qwen3:8b-q4_K_M";

// ---------------------------------------------------------------------------
// Test Cases: Tool Routing
// ---------------------------------------------------------------------------

interface ToolRoutingTestCase {
  id: string;
  message: string;
  /** Expected tool groups that SHOULD fire. */
  expectedTriggers: string[];
  /** Key tool names that must be in the selected set. */
  mustIncludeTools: string[];
  /** Description of what this tests. */
  description: string;
}

const TOOL_ROUTING_TESTS: ToolRoutingTestCase[] = [
  // --- Clear-cut cases (regex should ace these) ---
  {
    id: "ssh-explicit",
    message: "SSH into the melmbox server and check disk usage",
    expectedTriggers: ["ssh"],
    mustIncludeTools: ["ssh_connect", "ssh_run"],
    description: "Explicit SSH keyword",
  },
  {
    id: "code-search",
    message: "Find the definition of the selectTools function in the codebase",
    expectedTriggers: ["search"],
    mustIncludeTools: ["search_code", "find_files"],
    description: "Code search with 'find definition'",
  },
  {
    id: "web-url",
    message: "Can you scrape https://example.com and summarize it?",
    expectedTriggers: ["web"],
    mustIncludeTools: ["web_crawl"],
    description: "URL in message triggers web tools",
  },
  {
    id: "internet-search",
    message: "Search the web for the latest Bun release notes",
    expectedTriggers: ["web", "internet-search"],
    mustIncludeTools: ["internet_search"],
    description: "Explicit web search request",
  },
  {
    id: "knowledge-base",
    message: "Check my uploaded documents for information about the API spec",
    expectedTriggers: ["knowledge"],
    mustIncludeTools: ["search_knowledge"],
    description: "Knowledge base query",
  },
  {
    id: "mcp-connect",
    message: "Connect a new MCP server for database access",
    expectedTriggers: ["mcp"],
    mustIncludeTools: ["connect_mcp_server"],
    description: "MCP server connection",
  },

  // --- Ambiguous cases (semantic routing might outperform regex) ---
  {
    id: "ambiguous-deploy",
    message: "Deploy the latest build to the production server",
    expectedTriggers: ["ssh"],
    mustIncludeTools: ["ssh_connect", "ssh_run"],
    description: "Deploy implies SSH but doesn't use keyword directly",
  },
  {
    id: "ambiguous-analyze-logs",
    message: "Look at the server logs and find why requests are failing",
    expectedTriggers: ["search"],
    mustIncludeTools: ["search_code"],
    description: "Log analysis could be search or SSH depending on context",
  },
  {
    id: "ambiguous-architecture",
    message: "How does the authentication middleware work in this project?",
    expectedTriggers: ["search"],
    mustIncludeTools: ["search_code"],
    description: "Architecture question needs code search",
  },
  {
    id: "ambiguous-download",
    message: "Get me the latest stable release of ffmpeg for this machine",
    expectedTriggers: [],
    mustIncludeTools: [],
    description: "Download request - discoverable tool, not keyword triggered",
  },
  {
    id: "ambiguous-compare",
    message: "Compare the output of the old and new implementation",
    expectedTriggers: [],
    mustIncludeTools: [],
    description: "Vague comparison - might need exec_command (always-on)",
  },
  {
    id: "ambiguous-research",
    message: "I need to understand how WebSocket reconnection works in modern browsers",
    expectedTriggers: ["research", "web"],
    mustIncludeTools: ["internet_search"],
    description: "Research implies web search",
  },

  // --- Edge cases (tricky for both systems) ---
  {
    id: "edge-no-tools",
    message: "What's the capital of France?",
    expectedTriggers: [],
    mustIncludeTools: [],
    description: "Simple question - no extra tools needed",
  },
  {
    id: "edge-multi-tool",
    message: "SSH into melmbox, grep the logs for errors, and search the codebase for the error handler",
    expectedTriggers: ["ssh", "search"],
    mustIncludeTools: ["ssh_connect", "ssh_run", "search_code"],
    description: "Multi-tool request spanning SSH + code search",
  },
  {
    id: "edge-browser",
    message: "Go to the settings page and click the submit button to save changes",
    expectedTriggers: ["browser"],
    mustIncludeTools: ["browse_web"],
    description: "Browser interaction keywords",
  },
  {
    id: "edge-previous-result",
    message: "What was the output of the command I ran earlier?",
    expectedTriggers: ["tool-results"],
    mustIncludeTools: ["search_tool_results"],
    description: "Recall previous tool results",
  },
  {
    id: "edge-false-positive-button",
    message: "The button-down shirt looks good in the photo",
    expectedTriggers: [],
    mustIncludeTools: [],
    description: "Should NOT trigger browser tools (button-down exclusion)",
  },
  {
    id: "edge-false-positive-page",
    message: "Write a function that paginates results by page number",
    expectedTriggers: [],
    mustIncludeTools: [],
    description: "May false-positive on 'page' for web tools",
  },
  {
    id: "edge-implicit-web",
    message: "What is the current price of Bitcoin?",
    expectedTriggers: ["web", "internet-search"],
    mustIncludeTools: ["internet_search"],
    description: "Implicit web search need (current information)",
  },
  {
    id: "edge-file-ops",
    message: "Create a new configuration file with the database settings",
    expectedTriggers: [],
    mustIncludeTools: [],
    description: "File write - always-on tool, no extra triggers needed",
  },
];

// ---------------------------------------------------------------------------
// Test Cases: Summarization
// ---------------------------------------------------------------------------

interface SummarizationTestCase {
  id: string;
  transcript: string;
  /** Key facts that MUST appear in the summary. */
  requiredFacts: string[];
  description: string;
}

const SUMMARIZATION_TESTS: SummarizationTestCase[] = [
  {
    id: "sum-technical",
    transcript: `User: Can you check why the server is crashing?
Assistant: I'll look at the logs. Running \`journalctl -u bonobo-server --since "1 hour ago"\`
[Tool result: exec_command] Exit code 0. Output shows "SIGABRT at llama-server:2847" and "CUDA error: out of memory" repeated 3 times in the last hour.
Assistant: The crash is caused by CUDA OOM errors in llama-server. The model is running out of GPU memory. Let me check the current preset.
[Tool result: read_file] Current preset: qwen3.5-9b-q8 with contextSize: 65536 and gpuLayers: 40.
Assistant: Found the issue. The Q8_0 preset with 65K context and 40 GPU layers exceeds your 16GB VRAM. I'll reduce the context size to 32768.
User: Good, make that change.
Assistant: Updated the preset. The server should be stable now with 32K context.`,
    requiredFacts: [
      "CUDA OOM",
      "llama-server",
      "Q8_0",
      "65536",
      "32768",
      "16GB",
    ],
    description: "Technical debugging conversation with specific values",
  },
  {
    id: "sum-multi-tool",
    transcript: `User: I need to set up a new SSH connection to the raidbox server at 192.168.20.2.
Assistant: I'll establish the SSH connection.
[Tool result: ssh_connect] Connected to 192.168.20.2 as ishevchenko. Session ID: ssh-raidbox-001.
Assistant: Connected. What would you like me to do on raidbox?
User: Check if the Gitea service is running and restart it if it's not.
Assistant: Checking Gitea status.
[Tool result: ssh_run] systemctl status gitea: inactive (dead) since Wed 2026-04-02 08:30:12 UTC
Assistant: Gitea is down. Restarting it now.
[Tool result: ssh_run] systemctl restart gitea: Started. Active: active (running) since Wed 2026-04-02 10:15:33 UTC. PID: 4521.
Assistant: Gitea is back up and running on raidbox. PID 4521.
User: Great, also check the disk usage on /data.
[Tool result: ssh_run] df -h /data: /dev/sda1 3.6T 2.1T 1.4T 61% /data
Assistant: The /data partition is at 61% usage (2.1TB used of 3.6TB). You have 1.4TB free.`,
    requiredFacts: [
      "192.168.20.2",
      "raidbox",
      "Gitea",
      "restarted",
      "61%",
      "/data",
    ],
    description: "Multi-tool SSH session with IP, service names, and disk stats",
  },
  {
    id: "sum-short",
    transcript: `User: What's in my memory about the LTX video service?
[Tool result: search_memory] Found 1 result: "LTX-2.3 video generation runs on ComfyUI on melmbox (192.168.30.50). Uses LTX-Video-2.3-img2vid workflow. Port 8188."
Assistant: Your memory shows the LTX-2.3 video service runs on ComfyUI at melmbox (192.168.30.50:8188), using the img2vid workflow.`,
    requiredFacts: [
      "LTX-2.3",
      "ComfyUI",
      "melmbox",
      "8188",
    ],
    description: "Short exchange with specific service details",
  },
];

// ---------------------------------------------------------------------------
// Benchmark Runner
// ---------------------------------------------------------------------------

interface ToolRoutingResult {
  testId: string;
  system: "regex" | "lfm";
  triggersMatched: string[];
  toolsSelected: string[];
  expectedTriggers: string[];
  mustIncludeTools: string[];
  triggerAccuracy: number;   // 0-1: how many expected triggers fired
  toolAccuracy: number;      // 0-1: how many must-include tools were selected
  falsePositives: string[];  // triggers that fired but weren't expected
  latencyMs: number;
}

interface SummarizationResult {
  testId: string;
  system: "qwen3-8b" | "lfm";
  summary: string;
  factsRetained: string[];
  factsMissing: string[];
  retentionRate: number;     // 0-1
  latencyMs: number;
  tokenCount: number;
}

// ---------------------------------------------------------------------------
// Regex baseline runner
// ---------------------------------------------------------------------------

function runRegexToolRouting(test: ToolRoutingTestCase): ToolRoutingResult {
  const start = performance.now();
  const result = selectToolsWithMeta(test.message);
  const latencyMs = performance.now() - start;

  const toolNames = result.tools.map(t => t.name);

  // Calculate trigger accuracy
  const matchedExpected = test.expectedTriggers.filter(t =>
    result.triggersFired.includes(t)
  );
  const triggerAccuracy = test.expectedTriggers.length > 0
    ? matchedExpected.length / test.expectedTriggers.length
    : (result.triggersFired.length === 0 ? 1.0 : 0.0);

  // Calculate tool inclusion accuracy
  const foundTools = test.mustIncludeTools.filter(t => toolNames.includes(t));
  const toolAccuracy = test.mustIncludeTools.length > 0
    ? foundTools.length / test.mustIncludeTools.length
    : 1.0;

  // False positives: triggers that fired but weren't expected
  const falsePositives = result.triggersFired.filter(t =>
    !test.expectedTriggers.includes(t)
  );

  return {
    testId: test.id,
    system: "regex",
    triggersMatched: result.triggersFired,
    toolsSelected: toolNames,
    expectedTriggers: test.expectedTriggers,
    mustIncludeTools: test.mustIncludeTools,
    triggerAccuracy,
    toolAccuracy,
    falsePositives,
    latencyMs,
  };
}

// ---------------------------------------------------------------------------
// LFM model runner (via Ollama API)
// ---------------------------------------------------------------------------

const TOOL_INDEX = `Available tool groups and when to use them:
- ssh: Remote server access, deployment, file transfer (tools: ssh_connect, ssh_run, ssh_read_file, ssh_write_file, ssh_tunnel, ssh_list_connections, ssh_disconnect)
- search: Code search, find definitions, locate files, grep (tools: search_code, find_files, search_code_structural, list_symbols)
- web: Browse URLs, scrape pages, web crawl (tools: web_crawl, internet_search, search_web_index)
- internet-search: Search the web for current information (tools: internet_search)
- browser: Click elements, fill forms, navigate pages (tools: browse_web)
- knowledge: Query uploaded documents and knowledge base (tools: search_knowledge)
- tool-results: Recall output from previous tool calls (tools: search_tool_results)
- mcp: Connect MCP servers, discover new tools (tools: discover_tools, connect_mcp_server)
- discover: Find available tools, ask about capabilities (tools: discover_tools, connect_mcp_server)
- research: Investigate topics, learn about things (tools: internet_search)

Core tools (always available, don't list): exec_command, read_file, write_file, web_scrape, query_url, save_memory, search_memory, run_code, find_tool, call_tool`;

const TOOL_ROUTING_PROMPT = `You are a tool routing classifier. Given a user message, determine which tool groups should be activated.

${TOOL_INDEX}

Respond with ONLY a JSON object: {"groups": ["group1", "group2"], "tools": ["tool_name1", "tool_name2"]}
If no extra groups are needed (core tools suffice), respond: {"groups": [], "tools": []}
Do NOT explain. Output ONLY valid JSON.`;

async function callOllama(
  model: string,
  systemPrompt: string,
  userMessage: string,
  timeoutMs = 30_000,
): Promise<{ content: string; latencyMs: number }> {
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch(`${MELMBOX_OLLAMA}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessage },
        ],
        temperature: 0.1,
        max_tokens: 256,
        stream: false,
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`Ollama ${resp.status}: ${text.slice(0, 200)}`);
    }

    const data = await resp.json() as {
      choices: Array<{ message: { content: string } }>;
    };
    const latencyMs = performance.now() - start;
    return {
      content: data.choices?.[0]?.message?.content ?? "",
      latencyMs,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runLfmToolRouting(test: ToolRoutingTestCase): Promise<ToolRoutingResult> {
  const { content, latencyMs } = await callOllama(
    LFM_MODEL,
    TOOL_ROUTING_PROMPT,
    test.message,
  );

  // Parse LFM response
  let groups: string[] = [];
  let tools: string[] = [];
  try {
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      groups = parsed.groups ?? [];
      tools = parsed.tools ?? [];
    }
  } catch {
    log.warn(`[${test.id}] Failed to parse LFM response: ${content.slice(0, 100)}`);
  }

  // Calculate accuracy
  const matchedExpected = test.expectedTriggers.filter(t => groups.includes(t));
  const triggerAccuracy = test.expectedTriggers.length > 0
    ? matchedExpected.length / test.expectedTriggers.length
    : (groups.length === 0 ? 1.0 : 0.0);

  const foundTools = test.mustIncludeTools.filter(t => tools.includes(t));
  const toolAccuracy = test.mustIncludeTools.length > 0
    ? foundTools.length / test.mustIncludeTools.length
    : 1.0;

  const falsePositives = groups.filter(t => !test.expectedTriggers.includes(t));

  return {
    testId: test.id,
    system: "lfm",
    triggersMatched: groups,
    toolsSelected: tools,
    expectedTriggers: test.expectedTriggers,
    mustIncludeTools: test.mustIncludeTools,
    triggerAccuracy,
    toolAccuracy,
    falsePositives,
    latencyMs,
  };
}

// ---------------------------------------------------------------------------
// Summarization runners
// ---------------------------------------------------------------------------

async function runSummarization(
  model: string,
  system: "qwen3-8b" | "lfm",
  test: SummarizationTestCase,
): Promise<SummarizationResult> {
  const prompt = `Summarize the following conversation concisely. Preserve:
- Key decisions and conclusions
- Important technical details (file paths, commands, error messages, IPs, ports)
- Action items and current task context

Be concise but thorough. Output only the summary, no preamble.`;

  const appendThinkTag = system === "qwen3-8b" ? " /no_think" : "";

  const { content, latencyMs } = await callOllama(
    model,
    prompt + appendThinkTag,
    test.transcript,
    60_000,
  );

  // Strip thinking blocks from Qwen3 output
  const summary = stripThinkingBlock(content).trim();

  // Check fact retention (case-insensitive substring match)
  const factsRetained = test.requiredFacts.filter(fact =>
    summary.toLowerCase().includes(fact.toLowerCase())
  );
  const factsMissing = test.requiredFacts.filter(fact =>
    !summary.toLowerCase().includes(fact.toLowerCase())
  );

  return {
    testId: test.id,
    system,
    summary,
    factsRetained,
    factsMissing,
    retentionRate: factsRetained.length / test.requiredFacts.length,
    latencyMs,
    tokenCount: summary.split(/\s+/).length, // rough word count
  };
}

// ---------------------------------------------------------------------------
// Report Generator
// ---------------------------------------------------------------------------

interface BenchmarkReport {
  timestamp: string;
  toolRouting: {
    regex: ToolRoutingResult[];
    lfm: ToolRoutingResult[];
    regexAvgAccuracy: number;
    lfmAvgAccuracy: number;
    regexAvgLatencyMs: number;
    lfmAvgLatencyMs: number;
    regexFalsePositiveRate: number;
    lfmFalsePositiveRate: number;
  };
  summarization: {
    qwen3: SummarizationResult[];
    lfm: SummarizationResult[];
    qwen3AvgRetention: number;
    lfmAvgRetention: number;
    qwen3AvgLatencyMs: number;
    lfmAvgLatencyMs: number;
  };
}

function printReport(report: BenchmarkReport): void {
  console.log("\n" + "=".repeat(80));
  console.log("  LFM2-350M vs Current System Benchmark Report");
  console.log("  " + report.timestamp);
  console.log("=".repeat(80));

  // --- Tool Routing ---
  console.log("\n## Tool Routing: Regex vs LFM2-350M\n");
  console.log(
    `${"Test ID".padEnd(25)} | ${"Regex Acc".padEnd(10)} | ${"LFM Acc".padEnd(10)} | ${"Regex ms".padEnd(10)} | ${"LFM ms".padEnd(10)} | Winner`,
  );
  console.log("-".repeat(85));

  for (let i = 0; i < report.toolRouting.regex.length; i++) {
    const r = report.toolRouting.regex[i];
    const l = report.toolRouting.lfm[i];
    if (!l) continue;

    const rAcc = ((r.triggerAccuracy + r.toolAccuracy) / 2 * 100).toFixed(0);
    const lAcc = ((l.triggerAccuracy + l.toolAccuracy) / 2 * 100).toFixed(0);
    const winner =
      Number(rAcc) > Number(lAcc) ? "Regex" :
      Number(lAcc) > Number(rAcc) ? "LFM" : "Tie";

    console.log(
      `${r.testId.padEnd(25)} | ${(rAcc + "%").padEnd(10)} | ${(lAcc + "%").padEnd(10)} | ${r.latencyMs.toFixed(2).padEnd(10)} | ${l.latencyMs.toFixed(2).padEnd(10)} | ${winner}`,
    );

    // Show details for mismatches
    if (l.falsePositives.length > 0) {
      console.log(`  └─ LFM false positives: ${l.falsePositives.join(", ")}`);
    }
    if (r.falsePositives.length > 0) {
      console.log(`  └─ Regex false positives: ${r.falsePositives.join(", ")}`);
    }
  }

  console.log("-".repeat(85));
  console.log(
    `${"AVERAGE".padEnd(25)} | ${(report.toolRouting.regexAvgAccuracy * 100).toFixed(1).padEnd(9)}% | ${(report.toolRouting.lfmAvgAccuracy * 100).toFixed(1).padEnd(9)}% | ${report.toolRouting.regexAvgLatencyMs.toFixed(2).padEnd(10)} | ${report.toolRouting.lfmAvgLatencyMs.toFixed(2).padEnd(10)} |`,
  );
  console.log(
    `${"FALSE POSITIVE RATE".padEnd(25)} | ${(report.toolRouting.regexFalsePositiveRate * 100).toFixed(1).padEnd(9)}% | ${(report.toolRouting.lfmFalsePositiveRate * 100).toFixed(1).padEnd(9)}% |`,
  );

  // --- Summarization ---
  console.log("\n## Summarization: Qwen3-8B vs LFM2-350M\n");
  console.log(
    `${"Test ID".padEnd(20)} | ${"Q3 Retain".padEnd(10)} | ${"LFM Retain".padEnd(10)} | ${"Q3 ms".padEnd(10)} | ${"LFM ms".padEnd(10)} | ${"Q3 words".padEnd(10)} | ${"LFM words".padEnd(10)} | Winner`,
  );
  console.log("-".repeat(105));

  for (let i = 0; i < report.summarization.qwen3.length; i++) {
    const q = report.summarization.qwen3[i];
    const l = report.summarization.lfm[i];
    if (!l) continue;

    const winner =
      q.retentionRate > l.retentionRate ? "Qwen3" :
      l.retentionRate > q.retentionRate ? "LFM" : "Tie";

    console.log(
      `${q.testId.padEnd(20)} | ${(q.retentionRate * 100).toFixed(0).padEnd(9)}% | ${(l.retentionRate * 100).toFixed(0).padEnd(9)}% | ${q.latencyMs.toFixed(0).padEnd(10)} | ${l.latencyMs.toFixed(0).padEnd(10)} | ${String(q.tokenCount).padEnd(10)} | ${String(l.tokenCount).padEnd(10)} | ${winner}`,
    );

    if (l.factsMissing.length > 0) {
      console.log(`  └─ LFM missed: ${l.factsMissing.join(", ")}`);
    }
    if (q.factsMissing.length > 0) {
      console.log(`  └─ Qwen3 missed: ${q.factsMissing.join(", ")}`);
    }
  }

  console.log("-".repeat(105));
  console.log(
    `${"AVERAGE".padEnd(20)} | ${(report.summarization.qwen3AvgRetention * 100).toFixed(1).padEnd(9)}% | ${(report.summarization.lfmAvgRetention * 100).toFixed(1).padEnd(9)}% | ${report.summarization.qwen3AvgLatencyMs.toFixed(0).padEnd(10)} | ${report.summarization.lfmAvgLatencyMs.toFixed(0).padEnd(10)} |`,
  );

  // --- Verdict ---
  console.log("\n## Verdict\n");

  const routingWinner =
    report.toolRouting.regexAvgAccuracy >= report.toolRouting.lfmAvgAccuracy
      ? "REGEX (current system)"
      : "LFM2-350M";
  const sumWinner =
    report.summarization.qwen3AvgRetention >= report.summarization.lfmAvgRetention
      ? "QWEN3-8B (current system)"
      : "LFM2-350M";

  console.log(`Tool Routing Winner:   ${routingWinner}`);
  console.log(`Summarization Winner:  ${sumWinner}`);
  console.log(
    `Latency Ratio:         Regex is ${(report.toolRouting.lfmAvgLatencyMs / Math.max(report.toolRouting.regexAvgLatencyMs, 0.001)).toFixed(0)}x faster than LFM for routing`,
  );
  console.log(
    `                       Qwen3 takes ${report.summarization.qwen3AvgLatencyMs.toFixed(0)}ms vs LFM ${report.summarization.lfmAvgLatencyMs.toFixed(0)}ms for summarization`,
  );
  console.log();
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log("LFM2-350M vs Current System Benchmark");
  console.log("======================================\n");

  // --- Check LFM model availability ---
  console.log(`Checking LFM model availability at ${MELMBOX_OLLAMA}...`);
  try {
    const resp = await fetch(`${MELMBOX_OLLAMA}/v1/models`);
    const data = await resp.json() as { data: Array<{ id: string }> };
    const models = data.data?.map((m) => m.id) ?? [];
    const hasTarget = models.some((m) => m === LFM_MODEL || m.includes(LFM_MODEL.split(":")[0]));
    const hasQwen = models.some((m) => m.includes("qwen3"));
    console.log(`  Models: ${models.join(", ")}`);
    console.log(`  Target model: ${LFM_MODEL} — ${hasTarget ? "FOUND" : "NOT FOUND"}`);
    if (!hasTarget) {
      console.error(`\n  ERROR: Target model "${LFM_MODEL}" not found. Pull it first:`);
      console.error(`    ssh melmbox "ollama pull ${LFM_MODEL}"`);
      process.exit(1);
    }
    if (!hasQwen) {
      console.warn(`  WARNING: Qwen3 summarizer not found. Summarization benchmark will be skipped.`);
    }
    console.log("  OK\n");
  } catch (err) {
    console.error(`  ERROR: Cannot reach Ollama at ${MELMBOX_OLLAMA}`);
    console.error(`  ${err}`);
    process.exit(1);
  }

  // === Phase 1: Tool Routing Benchmark ===
  console.log("Phase 1: Tool Routing Benchmark");
  console.log("-------------------------------\n");

  const regexResults: ToolRoutingResult[] = [];
  const lfmResults: ToolRoutingResult[] = [];

  for (const test of TOOL_ROUTING_TESTS) {
    // Regex baseline (instant)
    const regexResult = runRegexToolRouting(test);
    regexResults.push(regexResult);

    // LFM model
    process.stdout.write(`  [${test.id}] LFM routing... `);
    try {
      const lfmResult = await runLfmToolRouting(test);
      lfmResults.push(lfmResult);
      const acc = ((lfmResult.triggerAccuracy + lfmResult.toolAccuracy) / 2 * 100).toFixed(0);
      console.log(`${acc}% accuracy, ${lfmResult.latencyMs.toFixed(0)}ms`);
    } catch (err) {
      console.log(`FAILED: ${err}`);
      lfmResults.push({
        testId: test.id,
        system: "lfm",
        triggersMatched: [],
        toolsSelected: [],
        expectedTriggers: test.expectedTriggers,
        mustIncludeTools: test.mustIncludeTools,
        triggerAccuracy: 0,
        toolAccuracy: 0,
        falsePositives: [],
        latencyMs: -1,
      });
    }

    // Small delay between LFM calls to avoid overwhelming Ollama
    await new Promise((r) => setTimeout(r, 200));
  }

  // === Phase 2: Summarization Benchmark ===
  console.log("\nPhase 2: Summarization Benchmark");
  console.log("--------------------------------\n");

  const qwen3Results: SummarizationResult[] = [];
  const lfmSumResults: SummarizationResult[] = [];

  for (const test of SUMMARIZATION_TESTS) {
    // Qwen3-8B baseline
    process.stdout.write(`  [${test.id}] Qwen3-8B summarizing... `);
    try {
      const qResult = await runSummarization(SUMMARIZER_MODEL, "qwen3-8b", test);
      qwen3Results.push(qResult);
      console.log(`${(qResult.retentionRate * 100).toFixed(0)}% retention, ${qResult.latencyMs.toFixed(0)}ms`);
    } catch (err) {
      console.log(`FAILED: ${err}`);
      qwen3Results.push({
        testId: test.id, system: "qwen3-8b", summary: "", factsRetained: [],
        factsMissing: test.requiredFacts, retentionRate: 0, latencyMs: -1, tokenCount: 0,
      });
    }

    // LFM-350M
    process.stdout.write(`  [${test.id}] LFM-350M summarizing... `);
    try {
      const lResult = await runSummarization(LFM_MODEL, "lfm", test);
      lfmSumResults.push(lResult);
      console.log(`${(lResult.retentionRate * 100).toFixed(0)}% retention, ${lResult.latencyMs.toFixed(0)}ms`);
    } catch (err) {
      console.log(`FAILED: ${err}`);
      lfmSumResults.push({
        testId: test.id, system: "lfm", summary: "", factsRetained: [],
        factsMissing: test.requiredFacts, retentionRate: 0, latencyMs: -1, tokenCount: 0,
      });
    }

    await new Promise((r) => setTimeout(r, 500));
  }

  // === Build Report ===
  const avg = (arr: number[]) => arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

  const report: BenchmarkReport = {
    timestamp: new Date().toISOString(),
    toolRouting: {
      regex: regexResults,
      lfm: lfmResults,
      regexAvgAccuracy: avg(regexResults.map(r => (r.triggerAccuracy + r.toolAccuracy) / 2)),
      lfmAvgAccuracy: avg(lfmResults.map(r => (r.triggerAccuracy + r.toolAccuracy) / 2)),
      regexAvgLatencyMs: avg(regexResults.map(r => r.latencyMs)),
      lfmAvgLatencyMs: avg(lfmResults.filter(r => r.latencyMs > 0).map(r => r.latencyMs)),
      regexFalsePositiveRate: avg(regexResults.map(r =>
        r.falsePositives.length / Math.max(r.triggersMatched.length, 1)
      )),
      lfmFalsePositiveRate: avg(lfmResults.map(r =>
        r.falsePositives.length / Math.max(r.triggersMatched.length, 1)
      )),
    },
    summarization: {
      qwen3: qwen3Results,
      lfm: lfmSumResults,
      qwen3AvgRetention: avg(qwen3Results.map(r => r.retentionRate)),
      lfmAvgRetention: avg(lfmSumResults.map(r => r.retentionRate)),
      qwen3AvgLatencyMs: avg(qwen3Results.filter(r => r.latencyMs > 0).map(r => r.latencyMs)),
      lfmAvgLatencyMs: avg(lfmSumResults.filter(r => r.latencyMs > 0).map(r => r.latencyMs)),
    },
  };

  printReport(report);

  // Save JSON report
  const reportPath = `benchmark-results/lfm-benchmark-${Date.now()}.json`;
  const { mkdirSync: mkdir, writeFileSync: writeFile } = await import("fs");
  mkdir("benchmark-results", { recursive: true });
  writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(`Full report saved to: ${reportPath}\n`);
}

main().catch((err) => {
  console.error("Benchmark failed:", err);
  process.exit(1);
});
