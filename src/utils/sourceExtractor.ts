import type { InlineToolCall, SourceCitation } from "../types/chat";

const WEB_TOOL_NAMES = new Set(["web_scrape", "query_url", "web_crawl"]);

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

/** Headings that are GitHub/site UI chrome, not meaningful page content. */
const JUNK_HEADINGS = /^(folders and files|packages|contributors|languages|releases|readme|skip to content|navigation|footer|sidebar|sign in|log in)/i;

/** Extract a human-readable title from tool result markdown, falling back to hostname. */
function extractTitle(url: string, result?: string): string {
  // GitHub repos: use "owner/repo" as a clean, reliable title
  const ghMatch = url.match(/github\.com\/([^/]+\/[^/]+)\/?$/);
  if (ghMatch) return ghMatch[1];

  if (result) {
    // Try all markdown headings, skip UI chrome
    const headings = result.matchAll(/^#{1,3}\s+(.+)/gm);
    for (const match of headings) {
      const title = match[1].trim().replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"); // strip md links
      if (title.length > 3 && title.length < 120 && !JUNK_HEADINGS.test(title)) {
        return title;
      }
    }
  }
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
