/**
 * Characterization tests for the thinkingRescue heuristic.
 *
 * Locks the current behavior of `THINKING_RESCUE_DSML_STRIP_REGEX` and the
 * `rescueThinking` extractor. The 50-char minimum is a strict `>` boundary
 * — preserve, do not "fix".
 */
import { describe, it, expect } from "bun:test";

import {
  THINKING_RESCUE_DSML_STRIP_REGEX,
  rescueThinking,
} from "../../../../services/chat/heuristics/thinkingRescue.js";
import { THINKING_RESCUE_MIN_CHARS } from "../../../../services/chat/shared/orchestratorConstants.js";

describe("THINKING_RESCUE_DSML_STRIP_REGEX", () => {
  it("strips a trailing DSML token through end-of-string", () => {
    const input = "reasoning here<\uff5cEND\uff5ctrailing junk";
    const result = input.replace(THINKING_RESCUE_DSML_STRIP_REGEX, "").trim();
    expect(result).toBe("reasoning here");
  });

  it("returns content unchanged when no DSML token is present", () => {
    const input = "plain reasoning with no markup";
    const result = input.replace(THINKING_RESCUE_DSML_STRIP_REGEX, "").trim();
    expect(result).toBe("plain reasoning with no markup");
  });

  it("strips from the FIRST DSML token onward when multiple are present", () => {
    const input = "before<\uff5cFOO\uff5cmiddle<\uff5cBAR\uff5cend";
    const result = input.replace(THINKING_RESCUE_DSML_STRIP_REGEX, "").trim();
    expect(result).toBe("before");
  });

  it("handles multi-line content followed by a DSML token", () => {
    const input = "line1\nline2\nline3<\uff5cEND\uff5cjunk\nmore junk";
    const result = input.replace(THINKING_RESCUE_DSML_STRIP_REGEX, "").trim();
    expect(result).toBe("line1\nline2\nline3");
  });
});

describe("rescueThinking", () => {
  it("returns empty string for undefined", () => {
    expect(rescueThinking(undefined)).toBe("");
  });

  it("returns empty string for an all-whitespace string", () => {
    expect(rescueThinking("   \n\t  ")).toBe("");
  });

  it("returns empty string for a short string below the threshold", () => {
    expect(rescueThinking("too short")).toBe("");
  });

  it("returns empty string for content of EXACTLY THINKING_RESCUE_MIN_CHARS (strict >)", () => {
    const exact = "a".repeat(THINKING_RESCUE_MIN_CHARS);
    expect(exact.length).toBe(THINKING_RESCUE_MIN_CHARS);
    expect(rescueThinking(exact)).toBe("");
  });

  it("returns content for length THINKING_RESCUE_MIN_CHARS + 1", () => {
    const justOver = "a".repeat(THINKING_RESCUE_MIN_CHARS + 1);
    expect(rescueThinking(justOver)).toBe(justOver);
  });

  it("strips trailing DSML markup and trims when input is long enough", () => {
    const reasoning = "this is a substantive piece of model reasoning that exceeds the threshold";
    const input = `  ${reasoning}<\uff5cEND\uff5cjunk trailing data  `;
    expect(rescueThinking(input)).toBe(reasoning);
  });

  it("trims surrounding whitespace when no DSML is present", () => {
    const reasoning = "this is a substantive piece of model reasoning that exceeds the threshold";
    expect(rescueThinking(`  ${reasoning}  `)).toBe(reasoning);
  });
});
