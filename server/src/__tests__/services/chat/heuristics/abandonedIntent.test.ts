/**
 * Characterization tests for the abandonedIntent heuristic.
 *
 * Locks the current behavior of `ABANDONED_INTENT_REGEX` and the
 * `detectAbandonedIntent` predicate (regex + token-cap portion only — the
 * orchestrator owns gating like `isLocalRequest`, `nudgeRetried`, etc.).
 */
import { describe, it, expect } from "bun:test";

import {
  ABANDONED_INTENT_REGEX,
  detectAbandonedIntent,
} from "../../../../services/chat/heuristics/abandonedIntent.js";
import { INTENT_TOKEN_CAP } from "../../../../services/chat/shared/orchestratorConstants.js";

describe("ABANDONED_INTENT_REGEX", () => {
  // Positive cases — model stated an intent and stopped.
  it("matches 'let me scrape this page'", () => {
    expect(ABANDONED_INTENT_REGEX.test("let me scrape this page")).toBe(true);
  });

  it("matches \"I'll search the docs\"", () => {
    expect(ABANDONED_INTENT_REGEX.test("I'll search the docs")).toBe(true);
  });

  it("matches 'I will look up'", () => {
    expect(ABANDONED_INTENT_REGEX.test("I will look up")).toBe(true);
  });

  it("matches \"I'm going to fetch\"", () => {
    expect(ABANDONED_INTENT_REGEX.test("I'm going to fetch")).toBe(true);
  });

  // Negative cases — benign phrasing that should be excluded.
  it("does not match 'let me know if you need anything' (lookahead excludes 'know')", () => {
    expect(
      ABANDONED_INTENT_REGEX.test("let me know if you need anything"),
    ).toBe(false);
  });

  it("does not match \"I'll let you decide\" (lookahead excludes 'let')", () => {
    expect(ABANDONED_INTENT_REGEX.test("I'll let you decide")).toBe(false);
  });

  it("does not match bare 'let me ' with no following word", () => {
    expect(ABANDONED_INTENT_REGEX.test("let me ")).toBe(false);
  });

  it("does not match bare 'i will' with no following word", () => {
    expect(ABANDONED_INTENT_REGEX.test("i will")).toBe(false);
  });

  // Documented quirk: the regex is unanchored, so substring phrasing inside a
  // larger sentence still matches. This is current behavior; do not "fix"
  // here — any change is a behavioral change for a later phase.
  it("DOES match embedded 'He said let me check' (current substring behavior)", () => {
    expect(ABANDONED_INTENT_REGEX.test("He said let me check")).toBe(true);
  });

  // Boundary cases around the `know\b` lookahead.
  it("does not match \"I'll know\" (excluded by (?!know\\b))", () => {
    expect(ABANDONED_INTENT_REGEX.test("I'll know")).toBe(false);
  });

  it("DOES match \"I'll knowingly\" (lookahead is 'know\\b' — 'knowingly' bypasses)", () => {
    expect(ABANDONED_INTENT_REGEX.test("I'll knowingly")).toBe(true);
  });
});

describe("detectAbandonedIntent", () => {
  it("returns true when content matches and tokens are below the cap", () => {
    expect(detectAbandonedIntent("let me scrape this page", INTENT_TOKEN_CAP - 1)).toBe(true);
  });

  it("returns false at the token cap boundary (strict <)", () => {
    expect(detectAbandonedIntent("let me scrape this page", INTENT_TOKEN_CAP)).toBe(false);
  });

  it("returns false when content does not match the regex", () => {
    expect(detectAbandonedIntent("here is the result you asked for", 10)).toBe(false);
  });

  it("scans only the trailing INTENT_TAIL_SCAN chars", () => {
    // Intent phrase at the start, padded with >250 chars of benign filler.
    const filler = " ".repeat(400) + "all done";
    expect(detectAbandonedIntent("let me scrape" + filler, 10)).toBe(false);
  });
});
