import { registerTool } from "../../services/tools/toolExecutor.js";
import { mcpClient } from "../../services/mcp/mcpClient.js";
import { searchService } from "../../services/search/meilisearchClient.js";
import { indexToolResult } from "../../services/stores/toolResultStore.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { extractMcpText } from "../../utils/mcpHelpers.js";
import { createLogger } from "../../utils/logger.js";
import { str, num } from "../../utils/toolArgs.js";

const log = createLogger("internet-search");

const MAX_QUERY_LENGTH = 500;
const VALID_TIME_RANGES = new Set(["day", "week", "month", "year"]);
const LANGUAGE_PATTERN = /^[a-z]{2}(-[A-Z]{2})?$/;

registerTool("internet_search", async (args, context) => {
  const query = str(args, "query").trim();

  if (!query) {
    return "Error: no search query provided";
  }

  if (query.length > MAX_QUERY_LENGTH) {
    return `Error: search query too long (${query.length} chars, max ${MAX_QUERY_LENGTH})`;
  }

  if (!mcpClient.isConnected("searxng")) {
    return "Error: SearXNG MCP server is not connected. Internet search is unavailable.";
  }

  const mcpArgs: Record<string, unknown> = { query };
  if (args.pageno !== undefined && args.pageno !== null) {
    const page = num(args, "pageno", 0);
    if (!Number.isFinite(page) || page < 1 || page > 20) {
      return "Error: pageno must be between 1 and 20";
    }
    mcpArgs.pageno = page;
  }
  if (args.time_range) {
    const tr = str(args, "time_range");
    if (!VALID_TIME_RANGES.has(tr)) {
      return `Error: invalid time_range "${tr}". Must be one of: day, week, month, year`;
    }
    mcpArgs.time_range = tr;
  }
  if (args.language) {
    const lang = str(args, "language");
    if (!LANGUAGE_PATTERN.test(lang)) {
      return `Error: invalid language code "${lang}". Expected format: "en" or "en-US"`;
    }
    mcpArgs.language = lang;
  }

  const result = await mcpClient.callTool(
    "searxng",
    "searxng_web_search",
    mcpArgs,
  );

  const rawText = extractMcpText(result);

  if (!rawText || rawText.trim().length < 10) {
    return `No results found for "${query}".`;
  }

  // Fire-and-forget: index each result into Meilisearch for future search_web_index queries
  indexSearchResults(query, rawText).catch((err) => {
    log.error(`indexing error: ${getErrorMessage(err)}`);
  });

  // Also index into local FTS5 for search_tool_results
  try {
    indexToolResult(context.convId, "internet_search", `search:${query}`, rawText);
  } catch (err) {
    log.debug(`FTS5 indexing error: ${getErrorMessage(err)}`);
  }

  return rawText;
});

/**
 * Parse search results from the MCP response text and index them into Meilisearch.
 * Best-effort — failures are logged but never surfaced to the user.
 */
async function indexSearchResults(
  query: string,
  rawText: string,
): Promise<void> {
  // Try to extract individual results from the text.
  // MCP-Searxng typically returns results separated by blank lines with URL/title/snippet.
  const blocks = rawText.split(/\n{2,}/);
  let indexed = 0;

  for (const block of blocks) {
    const urlMatch = block.match(/https?:\/\/[^\s)]+/);
    if (!urlMatch) continue;

    // Strip trailing punctuation that gets captured with the URL
    const url = urlMatch[0].replace(/[.,;:)\]>'"]+$/, "");
    // Use the first line (or the whole block minus URL) as title
    const lines = block.split("\n").filter((l) => l.trim());
    const title =
      lines[0]
        ?.replace(/^\d+\.\s*/, "")
        .replace(/https?:\/\/[^\s)]+/, "")
        .trim() || query;
    const content = lines.slice(1).join(" ").trim() || block.trim();

    try {
      await searchService.index(
        { url, title, content },
        "scraped_pages",
      );
      indexed++;
    } catch (err) {
      log.warn(`failed to index ${url}: ${getErrorMessage(err)}`);
    }
  }

  if (indexed > 0) {
    log.info(`indexed ${indexed} result(s) for "${query}"`);
  }
}
