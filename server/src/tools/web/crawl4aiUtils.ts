/**
 * Extract usable markdown content from Crawl4AI MCP tool responses.
 *
 * Crawl4AI tools (md, ask, crawl) return their results as JSON envelopes:
 *   {"url": "...", "markdown": "actual content here", "success": true, ...}
 *
 * For the `ask` tool, the answer may be in an "answer" field instead.
 * Sometimes the text is already plain markdown (not JSON). Handle both cases.
 */
export function extractCrawl4aiMarkdown(raw: string): string {
  if (!raw || !raw.trim()) return "";

  // Try to parse as JSON envelope
  try {
    const parsed = JSON.parse(raw.trim());

    // Single result object
    if (typeof parsed === "object" && !Array.isArray(parsed)) {
      // Prefer "answer" (from ask tool), then "markdown" (from md/crawl tool)
      const content = parsed.answer ?? parsed.markdown ?? parsed.content ?? "";
      if (typeof content === "string" && content.trim()) {
        return content.trim();
      }
      // If markdown is empty but success is true, return a helpful message
      if (parsed.success === true) {
        return "";
      }
      // Error from Crawl4AI
      if (parsed.error) {
        return `Error from Crawl4AI: ${parsed.error}`;
      }
    }

    // Array of results (from crawl tool)
    if (Array.isArray(parsed)) {
      const parts = parsed
        .map((item) => {
          if (typeof item === "string") return item;
          if (typeof item === "object" && item !== null) {
            const md = item.answer ?? item.markdown ?? item.content ?? "";
            if (typeof md === "string" && md.trim()) {
              const header = item.url ? `## ${item.url}\n\n` : "";
              return header + md.trim();
            }
          }
          return "";
        })
        .filter((s) => s.length > 0);
      return parts.join("\n\n---\n\n");
    }
  } catch {
    // Not JSON — treat as raw markdown/text (this is fine)
  }

  return raw.trim();
}
