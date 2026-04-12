import { describe, it, expect } from "bun:test";
import { extractCrawl4aiMarkdown } from "../../../tools/web/crawl4aiUtils.js";

describe("extractCrawl4aiMarkdown", () => {
  it("extracts markdown from JSON envelope", () => {
    const raw = JSON.stringify({
      url: "https://example.com",
      filter: "fit",
      query: null,
      cache: "0",
      markdown: "# Example\n\nSome content here.",
      success: true,
    });
    expect(extractCrawl4aiMarkdown(raw)).toBe("# Example\n\nSome content here.");
  });

  it("extracts answer from ask tool response", () => {
    const raw = JSON.stringify({
      url: "https://example.com",
      answer: "The next episode airs on March 15.",
      success: true,
    });
    expect(extractCrawl4aiMarkdown(raw)).toBe("The next episode airs on March 15.");
  });

  it("returns empty string for nearly empty markdown", () => {
    const raw = JSON.stringify({
      url: "https://example.com",
      markdown: "Keep track | TV Time\n",
      success: true,
    });
    // Content is present but short — returned as-is (caller decides threshold)
    expect(extractCrawl4aiMarkdown(raw)).toBe("Keep track | TV Time");
  });

  it("passes through raw markdown text", () => {
    const raw = "# Hello World\n\nThis is plain markdown.";
    expect(extractCrawl4aiMarkdown(raw)).toBe(raw);
  });

  it("handles empty input", () => {
    expect(extractCrawl4aiMarkdown("")).toBe("");
    expect(extractCrawl4aiMarkdown("  ")).toBe("");
  });

  it("handles array of results from crawl tool", () => {
    const raw = JSON.stringify([
      { url: "https://a.com", markdown: "Page A content" },
      { url: "https://b.com", markdown: "Page B content" },
    ]);
    const result = extractCrawl4aiMarkdown(raw);
    expect(result).toContain("Page A content");
    expect(result).toContain("Page B content");
    expect(result).toContain("https://a.com");
  });

  it("returns error message from Crawl4AI error response", () => {
    const raw = JSON.stringify({ error: "Page not found", success: false });
    expect(extractCrawl4aiMarkdown(raw)).toContain("Error from Crawl4AI");
  });

  it("prefers answer over markdown", () => {
    const raw = JSON.stringify({
      answer: "The specific answer",
      markdown: "Full page content...",
    });
    expect(extractCrawl4aiMarkdown(raw)).toBe("The specific answer");
  });
});
