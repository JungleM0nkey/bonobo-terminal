import type { InlineToolCall, SourceCitation } from "../types/chat";

const WEB_TOOL_NAMES = new Set(["web_scrape", "web_search", "web_crawl"]);

/** Extract deduplicated source citations from web tool calls on a message. */
export function extractSources(toolCalls?: InlineToolCall[]): SourceCitation[] {
  if (!toolCalls) return [];
  const seen = new Set<string>();
  const sources: SourceCitation[] = [];
  for (const tc of toolCalls) {
    if (!WEB_TOOL_NAMES.has(tc.name) || tc.status !== "done") continue;
    const url = tc.arguments.url as string | undefined;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    sources.push({ url, title: extractTitle(url, tc.result) });
  }
  return sources;
}

/** Extract a human-readable title from tool result markdown, falling back to hostname. */
function extractTitle(url: string, result?: string): string {
  if (result) {
    // Match first markdown heading (# or ##)
    const match = result.match(/^#{1,2}\s+(.+)/m);
    if (match) {
      const title = match[1].trim().replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"); // strip md links
      if (title.length > 3 && title.length < 120) return title;
    }
  }
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
