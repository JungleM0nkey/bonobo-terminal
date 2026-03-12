import { registerTool } from "../services/toolExecutor.js";
import { mcpClient } from "../services/mcpClient.js";
import { extractCrawl4aiMarkdown } from "./crawl4aiUtils.js";

registerTool("web_scrape", async (args, _context) => {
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

  // Truncate to avoid token explosion
  const maxLen = 10_000;
  return text.length > maxLen
    ? text.slice(0, maxLen) + "\n\n[Truncated — content too large]"
    : text;
});
