import { registerTool } from "../services/toolExecutor.js";
import { mcpClient } from "../services/mcpClient.js";
import { extractCrawl4aiMarkdown } from "./crawl4aiUtils.js";
import { filterByIntent } from "../services/toolResultStore.js";
import { getSessionState } from "../services/sessionState.js";

const FILTER_THRESHOLD = 8000;

registerTool("web_search", async (args, context) => {
  const url = String(args.url ?? "");
  const question = String(args.question ?? "");

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return "Error: URL must start with http:// or https://";
  }

  if (!question) {
    return "Error: A question is required for web_search.";
  }

  if (!mcpClient.isConnected("crawl4ai")) {
    return "Error: Crawl4AI MCP server is not connected. Web search is unavailable.";
  }

  // Use md tool with BM25 filter to get question-relevant page content.
  // The "ask" MCP tool is Crawl4AI library docs, NOT a URL Q&A endpoint.
  const result = await mcpClient.callTool("crawl4ai", "md", {
    url,
    f: "bm25",
    q: question,
  });

  // Extract text content from MCP result
  const rawText = result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");

  // Crawl4AI may return JSON envelope — extract the answer/markdown content
  const text = extractCrawl4aiMarkdown(rawText);

  if (!text || text.trim().length < 10) {
    return `Error: Could not extract useful content from ${url}. The page may require JavaScript rendering. Try a different URL.`;
  }

  // Intent-driven filtering for large results
  if (text.length > FILTER_THRESHOLD) {
    const query = getSessionState(context.convId).getQuery() ?? question;
    const filtered = filterByIntent(context.convId, "web_search", url, text, query);
    if (filtered) return filtered;
  }

  return text;
});
