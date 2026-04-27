/**
 * Characterization tests for the contentTruncation heuristic.
 *
 * Locks the current behavior of `isContentTruncated`. Documented quirks
 * (e.g. the 60-char string-tail window) are intentional — do not "fix"
 * here; behavioral changes belong in a later phase with the test updated.
 */
import { describe, it, expect } from "bun:test";

import { isContentTruncated } from "../../../../services/chat/heuristics/contentTruncation.js";

describe("isContentTruncated", () => {
  it("returns false for empty string", () => {
    expect(isContentTruncated("")).toBe(false);
  });

  it("returns false for plain text without fences or tags", () => {
    expect(isContentTruncated("hello world, this is plain prose.")).toBe(false);
  });

  it("returns false for an even (balanced) number of fences", () => {
    const content = "intro\n```\ncode here\n```\nafter";
    expect(isContentTruncated(content)).toBe(false);
  });

  it("returns true for an odd number of fences", () => {
    const content = "intro\n```\ncode here that never closes";
    expect(isContentTruncated(content)).toBe(true);
  });

  it("counts indented fences (1-3 leading spaces) as truncated when odd", () => {
    const content = "list:\n   ```\nstill open inside list item";
    expect(isContentTruncated(content)).toBe(true);
  });

  it("does NOT count tab-prefixed fence lines (CommonMark §4.5)", () => {
    // Two literal-space fences (balanced) with a tab-prefixed line that should
    // NOT be counted. Result: even → false.
    const balanced = "```\ncode\n```\n\t```not a fence";
    expect(isContentTruncated(balanced)).toBe(false);

    // One literal-space fence (odd) plus a tab-prefixed line. Tab line ignored
    // → fenceCount=1 → true.
    const oddWithTab = "\t```\nignored\n```\nbody";
    expect(isContentTruncated(oddWithTab)).toBe(true);
  });

  it("returns true when cut off mid-HTML tag in the last 200 chars", () => {
    const content = "some text\n<div class=\"foo";
    expect(isContentTruncated(content)).toBe(true);
  });

  it("returns false for closed HTML tags", () => {
    expect(isContentTruncated("<div>hello</div>")).toBe(false);
  });

  it("returns true when cut off mid-string literal in the last 60 chars", () => {
    expect(isContentTruncated('const x = "unterminated')).toBe(true);
  });

  it("returns false for a closed string literal", () => {
    expect(isContentTruncated('const x = "done"')).toBe(false);
  });

  it("string-tail check is limited to the last 60 chars (out-of-window quote → false)", () => {
    // Open quote, then >60 trailing chars of safe filler. The string-literal
    // scan only inspects the last 60 chars, so it does not see the quote.
    const filler = " ".repeat(80) + "tail content here";
    const content = 'const x = "unterminated' + filler;
    expect(isContentTruncated(content)).toBe(false);
  });

  it("returns true when fences are balanced but a string opens in the tail", () => {
    const content = "```\nok\n```\nconst x = \"open";
    expect(isContentTruncated(content)).toBe(true);
  });
});
