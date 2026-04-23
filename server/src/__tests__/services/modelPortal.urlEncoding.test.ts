/**
 * Tests for the URL-interpolation guards `validateRev` and `encodeRepoId`.
 * Both run on every HF URL template to prevent client input or upstream data
 * from escaping out of the intended URL-path slot.
 */
import { describe, it, expect } from "bun:test";
import { validateRev, encodeRepoId } from "../../services/modelPortal.js";

describe("validateRev", () => {
  it("accepts standard refs (main, tags, short SHAs)", () => {
    expect(validateRev("main")).toBe("main");
    expect(validateRev("v1.0.0")).toBe("v1.0.0");
    expect(validateRev("abc123")).toBe("abc123");
    expect(validateRev("develop")).toBe("develop");
    expect(validateRev("release_2024-01")).toBe("release_2024-01");
  });

  it("accepts 40-char lowercase hex commit shas", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(validateRev(sha)).toBe(sha);
  });

  it("rejects path-traversal and path-separator attempts", () => {
    expect(() => validateRev("../evil")).toThrow("invalid revision");
    expect(() => validateRev("..")).toThrow("invalid revision");
    expect(() => validateRev("main/../evil")).toThrow("invalid revision");
    expect(() => validateRev("evil..")).toThrow("invalid revision");
    expect(() => validateRev("a..b")).toThrow("invalid revision");
  });

  it("rejects refs containing URL-structural characters", () => {
    expect(() => validateRev("main/extra")).toThrow("invalid revision");
    expect(() => validateRev("main?q=1")).toThrow("invalid revision");
    expect(() => validateRev("main#frag")).toThrow("invalid revision");
    expect(() => validateRev("main&amp")).toThrow("invalid revision");
    expect(() => validateRev("ma in")).toThrow("invalid revision");
    expect(() => validateRev("main\\evil")).toThrow("invalid revision");
  });

  it("rejects empty, non-string, and overlong refs", () => {
    expect(() => validateRev("")).toThrow("invalid revision");
    expect(() => validateRev("a".repeat(41))).toThrow("invalid revision");
    expect(() => validateRev(null as unknown as string)).toThrow("invalid revision");
    expect(() => validateRev(undefined as unknown as string)).toThrow(
      "invalid revision",
    );
  });
});

describe("encodeRepoId", () => {
  it("preserves structural `/` and passes normal names through", () => {
    expect(encodeRepoId("user/repo")).toBe("user/repo");
    expect(encodeRepoId("Qwen/Qwen3-0.6B-GGUF")).toBe("Qwen/Qwen3-0.6B-GGUF");
    expect(encodeRepoId("bartowski/Llama-3.1-8B-Instruct-GGUF")).toBe(
      "bartowski/Llama-3.1-8B-Instruct-GGUF",
    );
  });

  it("encodes special characters within each segment", () => {
    // Spaces → %20
    expect(encodeRepoId("owner with space/repo")).toBe("owner%20with%20space/repo");
    // Unicode
    expect(encodeRepoId("owñer/repo")).toBe(`${encodeURIComponent("owñer")}/repo`);
    // Reserved chars
    expect(encodeRepoId("owner/repo?name")).toBe(
      `owner/${encodeURIComponent("repo?name")}`,
    );
  });

  it("rejects malformed repoIds", () => {
    expect(() => encodeRepoId("")).toThrow("invalid repoId");
    expect(() => encodeRepoId("no-slash")).toThrow("invalid repoId");
    expect(() => encodeRepoId("too/many/slashes")).toThrow("invalid repoId");
    expect(() => encodeRepoId("/leading-slash")).toThrow("invalid repoId");
    expect(() => encodeRepoId("trailing-slash/")).toThrow("invalid repoId");
    expect(() => encodeRepoId("//")).toThrow("invalid repoId");
  });
});
