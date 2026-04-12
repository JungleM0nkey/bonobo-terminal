/**
 * delegate_research — Sub-agent tool for web research delegation.
 *
 * Delegates research to a small tool-calling model (Qwen3 1.7B) that
 * autonomously searches and scrapes pages. Returns verified findings
 * with source citations. Falls back to null if the research agent is
 * unavailable — the main model then does its own search/scrape.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { researchAgent } from "../../services/agents/researchAgentService.js";
import { llamaManager } from "../../services/llama/llamaManager.js";
import { createLogger } from "../../utils/logger.js";
import { str, optStr } from "../../utils/toolArgs.js";

const log = createLogger("delegate-research");

const VALID_DEPTHS = new Set(["quick", "standard", "deep"]);

registerTool("delegate_research", async (args, context) => {
  const query = str(args, "query").trim();
  if (!query) {
    return "Error: no research query provided";
  }

  const rawDepth = optStr(args, "depth") ?? "standard";
  const depth = VALID_DEPTHS.has(rawDepth) ? rawDepth as "quick" | "standard" | "deep" : "standard";

  log.info(`Research delegation: "${query.slice(0, 80)}" (depth=${depth})`);
  context.onProgress?.(`Delegating research (depth=${depth})...`);

  const result = await researchAgent.research(
    query,
    depth,
    context.convId,
    context.onProgress,
    context.signal,
    () => llamaManager.markChunkReceived(),
  );

  if (!result) {
    return (
      "Research agent unavailable — no research model is loaded. " +
      "Use internet_search and web_scrape directly to research this topic."
    );
  }

  log.info(`Research complete: ${result.rounds} rounds, ${result.toolCallCount} tools, model=${result.model}`);

  // Format the result for the main model
  const header = `[Research agent completed: ${result.rounds} rounds, ${result.toolCallCount} tool calls, model: ${result.model}]\n\n`;
  return header + result.findings;
});
