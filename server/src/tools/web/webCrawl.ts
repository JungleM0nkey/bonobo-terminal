import { registerTool } from "../../services/tools/toolExecutor.js";
import { mcpClient } from "../../services/mcp/mcpClient.js";
import { extractCrawl4aiMarkdown } from "./crawl4aiUtils.js";
import { filterByIntent } from "../../services/stores/toolResultStore.js";
import { getSessionState } from "../../services/sessionState.js";
import { extractMcpText } from "../../utils/mcpHelpers.js";
import { str, num } from "../../utils/toolArgs.js";
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("web-crawl");

const FILTER_THRESHOLD = 8000;

/**
 * Resolver-first path: when a `web-fetch` capability is bound, use the typed
 * `crawl()` method. Returns a single concatenated markdown blob (so the
 * downstream pipeline — intent filter, return — sees the same shape as the
 * legacy MCP path), or `null` to fall back to MCP.
 *
 * Each page is prefixed with its URL as an H1 plus an `---` separator so the
 * model can tell page boundaries apart without parsing structured data.
 */
async function crawlViaResolver(
  startUrl: string,
  depth: number,
  maxPages: number,
): Promise<string | null> {
  try {
    const rt = getCapabilitiesRuntime();
    const client = rt.resolver.tryGetClient("web-fetch");
    if (!client) return null;
    const results = await client.crawl(startUrl, { depth, maxPages });
    if (results.length === 0) return null;
    const joined = results
      .map((r) => `# ${r.url}\n\n${r.markdown ?? ""}`)
      .join("\n\n---\n\n")
      .trim();
    return joined.length > 0 ? joined : null;
  } catch (err) {
    log.debug(`web-fetch resolver crawl failed for ${startUrl}: ${err}`);
    return null;
  }
}

registerTool("web_crawl", async (args, context) => {
  const url = str(args, "url");

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return "Error: URL must start with http:// or https://";
  }

  const maxDepth = args.max_depth !== undefined ? Math.min(num(args, "max_depth", 1), 3) : 1;
  const maxPages = args.max_pages !== undefined ? Math.min(num(args, "max_pages", 5), 20) : 5;

  // --- Preferred path: web-fetch capability resolver (typed client) ---
  let text: string | null = await crawlViaResolver(url, maxDepth, maxPages);

  // --- Fallback path: Crawl4AI MCP ---
  if (!text) {
    if (!mcpClient.isConnected("crawl4ai")) {
      return "Error: Crawl4AI MCP server is not connected. Web crawling is unavailable.";
    }

    // Crawl4AI MCP expects `urls` (array), but our tool exposes `url` (singular)
    // for simplicity — wrap it here.
    const crawlArgs: Record<string, unknown> = {
      urls: [url],
      max_depth: maxDepth,
      max_pages: maxPages,
    };

    const result = await mcpClient.callTool("crawl4ai", "crawl", crawlArgs);

    // Extract text content from MCP result
    const rawText = extractMcpText(result);

    // Crawl4AI may return JSON envelope(s) — extract the markdown content
    text = extractCrawl4aiMarkdown(rawText);
  }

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
