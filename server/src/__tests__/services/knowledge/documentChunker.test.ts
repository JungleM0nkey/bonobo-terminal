import { describe, test, expect } from "bun:test";
import { chunkDocument } from "../../../services/knowledge/documentChunker.js";

describe("chunkDocument", () => {
  test("splits markdown on headers", () => {
    const text = "# Intro\nSome text\n\n## Section A\nContent A\n\n## Section B\nContent B";
    const chunks = chunkDocument(text, "test.md");
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0].sectionTitle).toBe("Intro");
    expect(chunks[0].content).toContain("[Source: test.md");
  });

  test("adds overlap between chunks", () => {
    const longSection = "## Big Section\n" + "A".repeat(1200);
    const chunks = chunkDocument(longSection, "big.md", { maxChunkChars: 500, overlapChars: 100 });
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    // Verify the full overlap region (last 100 chars of chunk 0) appears at the
    // start of chunk 1's raw content (after stripping the metadata prefix).
    const stripPrefix = (c: string) => c.replace(/^\[Source:.*?\]\n\n/, "");
    const first = stripPrefix(chunks[0].content);
    const second = stripPrefix(chunks[1].content);
    const overlapRegion = first.slice(-100);
    expect(second.startsWith(overlapRegion)).toBe(true);
  });

  test("merges tiny chunks (<50 chars) with next", () => {
    const text = "## A\nHi\n\n## B\nReal content here with enough text to be a standalone chunk";
    const chunks = chunkDocument(text, "tiny.md");
    expect(chunks.some((c) => c.rawLength < 50)).toBe(false);
  });

  test("handles non-markdown files without header splitting", () => {
    const text = "line one\n\nline two\n\nline three";
    const chunks = chunkDocument(text, "notes.txt");
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(chunks[0].content).toContain("[Source: notes.txt]");
    expect(chunks[0].sectionTitle).toBe("");
  });

  test("clamps overlap if >= maxChunkChars", () => {
    const text = "## Section\n" + "X".repeat(600);
    const chunks = chunkDocument(text, "clamp.md", { maxChunkChars: 500, overlapChars: 1000 });
    expect(chunks.length).toBeGreaterThanOrEqual(1);
  });

  test("returns at least one chunk for empty-ish input", () => {
    const chunks = chunkDocument("hello", "small.md");
    expect(chunks.length).toBe(1);
  });

  test("includes metadata prefix with section title", () => {
    const text = "## Installation\nRun npm install";
    const chunks = chunkDocument(text, "readme.md");
    expect(chunks[0].content).toStartWith("[Source: readme.md | Installation]");
  });

  test("text before first header gets sectionTitle 'intro'", () => {
    const text =
      "This is a preamble paragraph with enough content to be a valid chunk.\n\n# First Header\n\nSection body content here.";
    const chunks = chunkDocument(text, "preamble.md");
    // At least the preamble and the header section should produce chunks
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    // The first chunk should carry the "intro" section title
    expect(chunks[0].sectionTitle).toBe("intro");
  });
});
