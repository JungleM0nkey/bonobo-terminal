import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { HFAuthProvider } from "../../../../services/downloadCoordinator/auth/hfAuthProvider.js";
import { GitHubAuthProvider } from "../../../../services/downloadCoordinator/auth/githubAuthProvider.js";
import { resolveHeaders, authChain } from "../../../../services/downloadCoordinator/auth/authChain.js";

// The default `authChain` providers read `process.env.HF_TOKEN` /
// `process.env.GITHUB_TOKEN` at call time (not module-load time), so an
// operator running tests with either var exported in their shell would see
// the resolveHeaders suite fail because the chain "helpfully" attaches a
// real Authorization header. We isolate the whole file's worker process
// from those vars and restore on teardown. Tests that pass an explicit
// tokenReader are unaffected. See F3 in
// `2026-05-11-downloadCoordinator-followups.md`.
const STASHED_ENV: Record<string, string | undefined> = {};
const STASHED_KEYS = ["HF_TOKEN", "GITHUB_TOKEN"] as const;

beforeAll(() => {
  for (const key of STASHED_KEYS) {
    STASHED_ENV[key] = process.env[key];
    delete process.env[key];
  }
});

afterAll(() => {
  for (const key of STASHED_KEYS) {
    const original = STASHED_ENV[key];
    if (original === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = original;
    }
  }
});

describe("HFAuthProvider", () => {
  it("returns Authorization Bearer header for huggingface.co URLs when token is set", () => {
    const provider = new HFAuthProvider(() => "test-token-123");
    const headers = provider.headersFor("https://huggingface.co/meta-llama/Llama-2-7b-hf");
    expect(headers).toEqual({ Authorization: "Bearer test-token-123" });
  });

  it("returns null for cdn-lfs.hf.co URLs even when token is set", () => {
    const provider = new HFAuthProvider(() => "test-token-123");
    const headers = provider.headersFor("https://cdn-lfs.hf.co/repos/meta-llama/Llama-2-7b-hf/abc123");
    expect(headers).toBeNull();
  });

  it("returns null when token is missing", () => {
    const provider = new HFAuthProvider(() => null);
    const headers = provider.headersFor("https://huggingface.co/meta-llama/Llama-2-7b-hf");
    expect(headers).toBeNull();
  });

  it("returns null for unrelated URLs", () => {
    const provider = new HFAuthProvider(() => "test-token-123");
    const headers = provider.headersFor("https://example.com/some/path");
    expect(headers).toBeNull();
  });
});

describe("GitHubAuthProvider", () => {
  it("returns Authorization Bearer header for github.com URLs when token is set", () => {
    const provider = new GitHubAuthProvider(() => "github-token-xyz");
    const headers = provider.headersFor("https://github.com/user/repo/releases/download/v1.0/artifact.zip");
    expect(headers).toEqual({ Authorization: "Bearer github-token-xyz" });
  });

  it("returns Authorization Bearer header for api.github.com URLs when token is set", () => {
    const provider = new GitHubAuthProvider(() => "github-token-xyz");
    const headers = provider.headersFor("https://api.github.com/repos/user/repo/releases/assets/12345");
    expect(headers).toEqual({ Authorization: "Bearer github-token-xyz" });
  });

  it("returns null when token is missing", () => {
    const provider = new GitHubAuthProvider(() => null);
    const headers = provider.headersFor("https://github.com/user/repo/releases/download/v1.0/artifact.zip");
    expect(headers).toBeNull();
  });

  it("returns null for unrelated URLs", () => {
    const provider = new GitHubAuthProvider(() => "github-token-xyz");
    const headers = provider.headersFor("https://example.com/some/path");
    expect(headers).toBeNull();
  });
});

describe("resolveHeaders", () => {
  it("merges providers and lets override win on collision", () => {
    const headers = resolveHeaders(
      "https://huggingface.co/meta-llama/Llama-2-7b-hf",
      { Authorization: "Bearer override-token" },
    );
    expect(headers).toEqual({ Authorization: "Bearer override-token" });
  });

  it("returns empty object for unrelated URL with no override", () => {
    const headers = resolveHeaders("https://example.com/foo");
    expect(headers).toEqual({});
  });

  it("applies override even when no provider matches", () => {
    const headers = resolveHeaders(
      "https://example.com/foo",
      { "X-Custom-Header": "custom-value" },
    );
    expect(headers).toEqual({ "X-Custom-Header": "custom-value" });
  });

  it("merges HF and GitHub providers without collision", () => {
    const hfUrl = "https://huggingface.co/some/model";
    const githubUrl = "https://api.github.com/repos/user/repo";

    // Test that we can get HF headers
    const hfHeaders = resolveHeaders(hfUrl);
    // HF provider will return null because getHfToken() returns null by default
    expect(hfHeaders).toEqual({});

    // Test that we can get GitHub headers
    const githubHeaders = resolveHeaders(githubUrl);
    // GitHub provider will return null because process.env.GITHUB_TOKEN is not set
    expect(githubHeaders).toEqual({});
  });
});

describe("authChain default instance", () => {
  it("contains HFAuthProvider and GitHubAuthProvider", () => {
    expect(authChain.length).toBe(2);
    expect(authChain[0]).toBeInstanceOf(HFAuthProvider);
    expect(authChain[1]).toBeInstanceOf(GitHubAuthProvider);
  });
});
