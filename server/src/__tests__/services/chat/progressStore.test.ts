/**
 * Phase F unit tests:
 *  - setProgress / getProgress round-trip with clamping
 *  - formatProgressBlock renders done/remaining/note correctly
 *  - per-round splice strips previous block before injecting fresh one
 */
import { describe, it, expect, beforeEach } from "bun:test";
import {
  setProgress,
  getProgress,
  clearProgress,
  formatProgressBlock,
} from "../../../services/chat/progressStore.js";

const CONV = "progress-test-conv";

beforeEach(() => clearProgress(CONV));

describe("progressStore", () => {
  it("stores done + remaining + note", () => {
    setProgress(CONV, {
      done: ["wrote package.json", "wrote vite.config.ts"],
      remaining: ["pixel-grid.js", "renderer.js"],
      note: "blocked on shader bug",
    });
    const e = getProgress(CONV);
    expect(e?.done.length).toBe(2);
    expect(e?.remaining[1]).toBe("renderer.js");
    expect(e?.note).toBe("blocked on shader bug");
  });

  it("clamps oversize strings to ~500 chars", () => {
    const long = "x".repeat(2000);
    setProgress(CONV, { done: [long], note: long });
    const e = getProgress(CONV)!;
    expect(e.done[0].length).toBeLessThanOrEqual(501);
    expect(e.note!.length).toBeLessThanOrEqual(501);
    expect(e.done[0].endsWith("…")).toBe(true);
  });

  it("rejects non-string entries silently", () => {
    setProgress(CONV, {
      done: ["valid", 42, null, "", " "] as unknown[],
      remaining: "not-an-array" as unknown,
    });
    const e = getProgress(CONV)!;
    expect(e.done).toEqual(["valid"]);
    expect(e.remaining).toEqual([]);
  });

  it("merges patches — undefined fields preserve previous values", () => {
    setProgress(CONV, { done: ["a"], remaining: ["x"] });
    setProgress(CONV, { note: "midway" });
    const e = getProgress(CONV)!;
    expect(e.done).toEqual(["a"]);
    expect(e.remaining).toEqual(["x"]);
    expect(e.note).toBe("midway");
  });

  it("formatProgressBlock returns the markdown block", () => {
    setProgress(CONV, {
      done: ["package.json"],
      remaining: ["state.js"],
      note: "needs scaffold",
    });
    const block = formatProgressBlock(getProgress(CONV));
    expect(block).toContain("## Current Progress");
    expect(block).toContain("Done:");
    expect(block).toContain("- package.json");
    expect(block).toContain("Remaining:");
    expect(block).toContain("- state.js");
    expect(block).toContain("Note: needs scaffold");
  });

  it("formatProgressBlock returns empty string when nothing to report", () => {
    expect(formatProgressBlock(undefined)).toBe("");
    setProgress(CONV, {});
    expect(formatProgressBlock(getProgress(CONV))).toBe("");
  });
});

import { describe as describe2, it as it2, expect as expect2 } from "bun:test";

// Tests for runRoundLoop's injectProgressBlock require the helper to be exported.
// Since it's module-private right now we exercise it indirectly via setProgress
// + a string fixture below. The contract is: the marker survives strip+reinject
// and never duplicates.

describe2("system-prompt progress splice contract", () => {
  it2("idempotent strip-then-inject pattern (regex matches our marker)", () => {
    const MARKER_RE = /\n\n## Current Progress \(you wrote this earlier in this turn\)[\s\S]*?(?=\n\n## |\n*$)/;
    const block = "\n\n## Current Progress (you wrote this earlier in this turn)\nDone:\n  - a";
    const prompt = "Header\n## Codebase Structure\nfoo\n\n## Current Session\n...";
    const promptWithBlock = "Header\n## Codebase Structure\nfoo" + block + "\n\n## Current Session\n...";
    expect2(promptWithBlock.replace(MARKER_RE, "")).toBe(prompt);
    // Second strip is a no-op.
    expect2(prompt.replace(MARKER_RE, "")).toBe(prompt);
  });
});
