import { registerTool } from "../services/toolExecutor.js";
import { mcpClient } from "../services/mcpClient.js";
import { extractCrawl4aiMarkdown } from "./crawl4aiUtils.js";
import { filterByIntent } from "../services/toolResultStore.js";
import { getSessionState } from "../services/sessionState.js";

const FILTER_THRESHOLD = 8000;

registerTool("web_crawl", async (args, context) => {
  const url = String(args.url ?? "");

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return "Error: URL must start with http:// or https://";
  }

  if (!mcpClient.isConnected("crawl4ai")) {
    return "Error: Crawl4AI MCP server is not connected. Web crawling is unavailable.";
  }

  const crawlArgs: Record<string, unknown> = { url };

  if (args.max_depth !== undefined) {
    crawlArgs.max_depth = Number(args.max_depth);
  }
  if (args.max_pages !== undefined) {
    crawlArgs.max_pages = Number(args.max_pages);
  }

  const result = await mcpClient.callTool("crawl4ai", "crawl", crawlArgs);

  // Extract text content from MCP result
  const rawText = result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");

  // Crawl4AI may return JSON envelope(s) — extract the markdown content
  const text = extractCrawl4aiMarkdown(rawText);

  if (!text) return "No content could be extracted from the crawled pages.";

  // Intent-driven filtering for large crawl results
  if (text.length > FILTER_THRESHOLD) {
    const query = getSessionState(context.convId).getQuery();
    if (query) {
      const filtered = filterByIntent(context.convId, "web_crawl", url, text, query);
      if (filtered) return filtered;
    }
  }

  return text;
});
