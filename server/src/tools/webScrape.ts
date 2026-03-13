import { registerTool } from "../services/toolExecutor.js";
import { mcpClient } from "../services/mcpClient.js";
import { extractCrawl4aiMarkdown } from "./crawl4aiUtils.js";
import { filterByIntent } from "../services/toolResultStore.js";
import { getSessionState } from "../services/sessionState.js";

/** Threshold above which intent-driven filtering is applied. */
const FILTER_THRESHOLD = 8000;

registerTool("web_scrape", async (args, context) => {
  const url = String(args.url ?? "");

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return "Error: URL must start with http:// or https://";
  }

  if (!mcpClient.isConnected("crawl4ai")) {
    return "Error: Crawl4AI MCP server is not connected. Web scraping is unavailable.";
  }

  const result = await mcpClient.callTool("crawl4ai", "md", { url });

  // Extract text content from MCP result
  const rawText = result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");

  // Crawl4AI returns JSON envelope — extract the markdown content
  const text = extractCrawl4aiMarkdown(rawText);

  if (!text || text.trim().length < 20) {
    return `Error: Page at ${url} returned very little content (may require JavaScript rendering). Try a different URL or a simpler page.`;
  }

  // Intent-driven filtering: if content is large, index and return only relevant sections
  if (text.length > FILTER_THRESHOLD) {
    const query = getSessionState(context.convId).getQuery();
    if (query) {
      const filtered = filterByIntent(context.convId, "web_scrape", url, text, query);
      if (filtered) return filtered;
    }
  }

  return text;
});
