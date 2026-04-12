import { registerTool } from "../../services/tools/toolExecutor.js";
import { mcpClient } from "../../services/mcp/mcpClient.js";
import { extractCrawl4aiMarkdown } from "./crawl4aiUtils.js";
import { filterByIntent } from "../../services/stores/toolResultStore.js";
import { getSessionState } from "../../services/sessionState.js";
import { extractMcpText } from "../../utils/mcpHelpers.js";
import { str, num } from "../../utils/toolArgs.js";

const FILTER_THRESHOLD = 8000;

registerTool("web_crawl", async (args, context) => {
  const url = str(args, "url");

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return "Error: URL must start with http:// or https://";
  }

  if (!mcpClient.isConnected("crawl4ai")) {
    return "Error: Crawl4AI MCP server is not connected. Web crawling is unavailable.";
  }

  // Crawl4AI MCP expects `urls` (array), but our tool exposes `url` (singular)
  // for simplicity — wrap it here.
  const crawlArgs: Record<string, unknown> = { urls: [url] };

  const maxDepth = args.max_depth !== undefined ? Math.min(num(args, "max_depth", 1), 3) : 1;
  crawlArgs.max_depth = maxDepth;

  const maxPages = args.max_pages !== undefined ? Math.min(num(args, "max_pages", 5), 20) : 5;
  crawlArgs.max_pages = maxPages;

  const result = await mcpClient.callTool("crawl4ai", "crawl", crawlArgs);

  // Extract text content from MCP result
  const rawText = extractMcpText(result);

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
