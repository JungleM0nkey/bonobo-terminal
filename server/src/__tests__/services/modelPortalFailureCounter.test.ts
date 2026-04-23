/**
 * Unit tests for the per-repo consecutive-failure counter used by modelPortal
 * to throttle log noise on transient HF failures.
 *
 * Contract:
 *  - Transient errors (network timeout, 5xx, 429) log at .debug on first 2
 *    consecutive failures for a given repoId, promote to .warn on the 3rd+.
 *  - Auth errors (401/403) always log at .warn since they require user action.
 *  - A successful call resets the counter for that repoId.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import {
  classifyHFError,
  noteHFFailure,
  noteHFSuccess,
  _resetHFFailureCounterForTests,
} from "../../services/modelPortal.js";
import { HFAuthError } from "../../services/modelPortal.js";

describe("classifyHFError", () => {
  it("classifies a ratelimit HFAuthError as transient", () => {
    const err = new HFAuthError(429, "ratelimit", "rate limited");
    expect(classifyHFError(err)).toBe("transient");
  });

  it("classifies needs-token HFAuthError as auth", () => {
    const err = new HFAuthError(401, "needs-token", "needs token");
    expect(classifyHFError(err)).toBe("auth");
  });

  it("classifies gated HFAuthError as auth", () => {
    const err = new HFAuthError(403, "gated", "gated");
    expect(classifyHFError(err)).toBe("auth");
  });

  it("classifies 5xx-shaped errors as transient", () => {
    expect(classifyHFError(new Error("HF search failed: 502"))).toBe("transient");
    expect(classifyHFError(new Error("HF tree failed: 503"))).toBe("transient");
    expect(classifyHFError(new Error("HF repo-info failed: 500"))).toBe("transient");
  });

  it("classifies network timeout/connection errors as transient", () => {
    const timeoutErr = Object.assign(new Error("fetch timeout"), { code: "ETIMEDOUT" });
    expect(classifyHFError(timeoutErr)).toBe("transient");
    const resetErr = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    expect(classifyHFError(resetErr)).toBe("transient");
  });

  it("classifies unknown / 4xx-except-auth errors as other", () => {
    expect(classifyHFError(new Error("HF search failed: 400"))).toBe("other");
  });
});

describe("per-repo failure counter", () => {
  beforeEach(() => {
    _resetHFFailureCounterForTests();
  });

  it("returns false (stay at debug) on the first 2 transient failures", () => {
    expect(noteHFFailure("a/b", "transient")).toBe(false);
    expect(noteHFFailure("a/b", "transient")).toBe(false);
  });

  it("returns true (promote to warn) on the 3rd+ consecutive transient failure", () => {
    noteHFFailure("a/b", "transient");
    noteHFFailure("a/b", "transient");
    expect(noteHFFailure("a/b", "transient")).toBe(true);
    expect(noteHFFailure("a/b", "transient")).toBe(true);
  });

  it("always returns true (warn) for auth-class errors", () => {
    expect(noteHFFailure("a/b", "auth")).toBe(true);
  });

  it("resets the counter after a success", () => {
    noteHFFailure("a/b", "transient");
    noteHFFailure("a/b", "transient");
    noteHFSuccess("a/b");
    expect(noteHFFailure("a/b", "transient")).toBe(false);
    expect(noteHFFailure("a/b", "transient")).toBe(false);
    expect(noteHFFailure("a/b", "transient")).toBe(true);
  });

  it("tracks counters independently per repo", () => {
    noteHFFailure("a/b", "transient");
    noteHFFailure("a/b", "transient");
    expect(noteHFFailure("c/d", "transient")).toBe(false);
    expect(noteHFFailure("a/b", "transient")).toBe(true);
  });
});
