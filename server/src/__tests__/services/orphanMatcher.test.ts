/**
 * Unit tests for `orphanMatcher`. Coverage focuses on the pure pieces:
 *
 *   - `extractHFRepoHints` — parsing GGUF metadata key/value pairs into a
 *     deduplicated list of `<owner>/<repo>` slugs.
 *
 * Cascade integration (HF API + SHA verification) is intentionally NOT in
 * this file — those paths require either network access or a heavy mock
 * harness, and live-validation belongs alongside `modelPortal.live.ts`. The
 * promotion path (`promote()`) is tested indirectly via the cascade in the
 * future `*.live.ts` companion. For deterministic suites, the pure helpers
 * here are what we can verify cheaply.
 */
import { describe, it, expect } from "bun:test";
import { extractHFRepoHints } from "../../services/modelPortal.js";

describe("extractHFRepoHints", () => {
  it("returns an empty array when none of the recognised keys are present", () => {
    expect(extractHFRepoHints({})).toEqual([]);
    expect(extractHFRepoHints({ "general.architecture": "qwen2" })).toEqual([]);
  });

  it("parses owner/repo from a full huggingface.co URL", () => {
    const hints = extractHFRepoHints({
      "general.url": "https://huggingface.co/Qwen/Qwen3-Coder-30B-Instruct",
    });
    expect(hints).toEqual(["Qwen/Qwen3-Coder-30B-Instruct"]);
  });

  it("strips trailing path segments from the URL", () => {
    const hints = extractHFRepoHints({
      "general.source.url":
        "https://huggingface.co/bartowski/Foo-Bar-GGUF/blob/main/Foo-Bar-Q4_K_M.gguf",
    });
    expect(hints).toEqual(["bartowski/Foo-Bar-GGUF"]);
  });

  it("accepts a bare owner/repo slug (no protocol)", () => {
    const hints = extractHFRepoHints({
      "general.repo": "deepseek-ai/DeepSeek-V2.5",
    });
    expect(hints).toEqual(["deepseek-ai/DeepSeek-V2.5"]);
  });

  it("walks every recognised hint key in order, deduplicating repeats", () => {
    const hints = extractHFRepoHints({
      "general.url": "https://huggingface.co/Qwen/Qwen3-8B",
      "general.source.url": "https://huggingface.co/Qwen/Qwen3-8B/blob/main/foo.gguf",
      "general.repo_url": "https://huggingface.co/bartowski/Qwen3-8B-GGUF",
    });
    expect(hints).toEqual(["Qwen/Qwen3-8B", "bartowski/Qwen3-8B-GGUF"]);
  });

  it("ignores values that aren't strings", () => {
    const hints = extractHFRepoHints({
      "general.url": 12345 as unknown as string,
      "general.repo": null as unknown as string,
    });
    expect(hints).toEqual([]);
  });

  it("ignores strings that don't match either URL or slug shape", () => {
    const hints = extractHFRepoHints({
      "general.url": "https://example.com/some/page",
      "general.repo": "nope just a name",
      "general.source.repository": "owner/repo/extra-segment",
    });
    expect(hints).toEqual([]);
  });

  it("recognises the source.huggingface.repository key used by some converters", () => {
    const hints = extractHFRepoHints({
      "general.source.huggingface.repository": "moonshotai/Kimi-K2-Instruct",
    });
    expect(hints).toEqual(["moonshotai/Kimi-K2-Instruct"]);
  });

  it("treats hint URLs case-insensitively but preserves the slug case", () => {
    const hints = extractHFRepoHints({
      "general.url": "HTTPS://HUGGINGFACE.CO/Qwen/Qwen3-8B",
    });
    expect(hints).toEqual(["Qwen/Qwen3-8B"]);
  });
});
