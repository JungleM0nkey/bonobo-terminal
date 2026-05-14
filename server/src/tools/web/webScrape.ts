import { registerTool } from "../../services/tools/toolExecutor.js";
import { mcpClient } from "../../services/mcp/mcpClient.js";
import { extractCrawl4aiMarkdown } from "./crawl4aiUtils.js";
import { filterByIntent } from "../../services/stores/toolResultStore.js";
import { getSessionState } from "../../services/sessionState.js";
import { extractMcpText } from "../../utils/mcpHelpers.js";
import { getProxyForUrl } from "../../config/proxyConfig.js";
import { createLogger } from "../../utils/logger.js";
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";

const log = createLogger("web-scrape");

/**
 * Resolver-first path: when a `web-fetch` capability is bound (typically via
 * Hosts → Crawl4AI provider), use the typed client. Returns the extracted
 * markdown, or `null` to signal "fall back to the legacy MCP path".
 *
 * We swallow errors and resolver misses identically — both translate into a
 * null return so the caller can transparently try the legacy MCP path before
 * giving up.
 */
async function scrapeViaResolver(url: string): Promise<string | null> {
  try {
    const rt = getCapabilitiesRuntime();
    const client = rt.resolver.tryGetClient("web-fetch");
    if (!client) return null;
    const result = await client.fetch(url);
    const md = result.markdown?.trim() ?? "";
    if (md.length < 20) return null;
    return md;
  } catch (err) {
    log.debug(`web-fetch resolver failed for ${url}: ${err}`);
    return null;
  }
}

/** Threshold above which intent-driven filtering is applied. */
const FILTER_THRESHOLD = 8000;

/** Timeout for the curl fallback (15s). */
const CURL_TIMEOUT_MS = 15_000;

/**
 * Lightweight HTML → readable text extraction.
 * Strips tags, decodes common entities, collapses whitespace.
 * Not perfect but sufficient for fallback content extraction.
 */
function htmlToText(html: string): string {
  let text = html;
  // Remove script, style, nav, footer, header blocks
  text = text.replace(/<(script|style|nav|footer|header|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  // Convert <br>, <p>, <div>, <li>, headings to newlines
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, "\n");
  text = text.replace(/<(p|div|li|h[1-6]|tr|blockquote)\b[^>]*>/gi, "\n");
  // Strip remaining tags
  text = text.replace(/<[^>]+>/g, "");
  // Decode common HTML entities
  text = text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
  // Collapse whitespace: multiple blank lines → max 2, trailing spaces
  text = text.replace(/[ \t]+/g, " ");
  text = text.replace(/\n{3,}/g, "\n\n");
  return text.trim();
}

/**
 * Fallback: fetch URL with curl and extract text from raw HTML.
 * Returns null if curl fails or content is too short.
 */
async function curlFallback(url: string): Promise<string | null> {
  try {
    const curlArgs = ["curl", "-sL", "--max-time", "12", "--max-filesize", "2097152",
       "-H", "User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"];

    // Inject proxy for public URLs
    const proxy = getProxyForUrl(url, "web");
    if (proxy) curlArgs.push("--proxy", proxy);

    curlArgs.push(url);

    const proc = Bun.spawn(
      curlArgs,
      { stdout: "pipe", stderr: "pipe" },
    );

    const output = await Promise.race([
      new Response(proc.stdout).text(),
      new Promise<null>((r) => setTimeout(() => r(null), CURL_TIMEOUT_MS)),
    ]);

    if (!output) return null;

    // Detect Cloudflare challenge pages
    if (output.includes("Just a moment...") && output.includes("challenge-platform")) {
      return null;
    }

    const text = htmlToText(output);
    if (text.length < 50) return null;

    log.info(`curl fallback succeeded for ${url} (${text.length} chars)`);
    return text;
  } catch {
    return null;
  }
}

registerTool("web_scrape", async (args, context) => {
  const url = String(args.url ?? "");

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return "Error: URL must start with http:// or https://";
  }

  // --- Preferred path: web-fetch capability resolver (typed client) ---
  let text: string | null = await scrapeViaResolver(url);

  // --- Primary path: Crawl4AI MCP (legacy / unbound-resolver fallback) ---
  if (!text && mcpClient.isConnected("crawl4ai")) {
    try {
      const result = await mcpClient.callTool("crawl4ai", "md", { url });
      const rawText = extractMcpText(result);
      const extracted = extractCrawl4aiMarkdown(rawText);
      if (extracted && !extracted.startsWith("Error from Crawl4AI") && extracted.trim().length >= 20) {
        text = extracted;
      } else {
        log.debug(`Crawl4AI returned insufficient content for ${url}: ${extracted?.slice(0, 80)}`);
      }
    } catch (err) {
      log.debug(`Crawl4AI failed for ${url}: ${err}`);
    }
  }

  // --- Fallback path: curl + HTML extraction ---
  if (!text) {
    log.info(`Crawl4AI unavailable/failed for ${url}, trying curl fallback`);
    text = await curlFallback(url);
    if (text) {
      // Prefix so the model knows this is a degraded extraction
      text = `[Extracted via fallback — content may be incomplete]\n\n${text}`;
    }
  }

  if (!text) {
    return `Error: Could not scrape ${url}. Both Crawl4AI and curl fallback failed. The page may require JavaScript rendering or be behind a CAPTCHA. Try a different source URL.`;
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
