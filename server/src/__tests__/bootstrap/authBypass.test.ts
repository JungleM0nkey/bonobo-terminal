// server/src/__tests__/bootstrap/authBypass.test.ts
//
// Covers the `isPublicApiPath` predicate (preview-proxy carve-out) and the
// integration shape: an unauthenticated request to a preview path must NOT
// be rejected with 401 by the Bearer middleware. It can still 404 (no such
// project) or 401 from the preview-token gate inside the proxy handler —
// both of those are correct.

import { describe, test, expect } from "bun:test";
import { isPublicApiPath } from "../../bootstrap/app.js";

describe("isPublicApiPath — preview proxy bypass", () => {
  test("bypasses GET preview paths", () => {
    expect(isPublicApiPath("/api/projects/foo/runners/bar/preview")).toBe(true);
    expect(isPublicApiPath("/api/projects/foo/runners/bar/preview/")).toBe(true);
    expect(isPublicApiPath("/api/projects/foo/runners/bar/preview/index.html")).toBe(true);
    expect(
      isPublicApiPath("/api/projects/abc-123/runners/01HXYZ/preview/static/app.js"),
    ).toBe(true);
  });

  test("does NOT bypass adjacent runner paths", () => {
    expect(isPublicApiPath("/api/projects/foo/runners")).toBe(false);
    expect(isPublicApiPath("/api/projects/foo/runners/bar")).toBe(false);
    expect(isPublicApiPath("/api/projects/foo/runners/bar/restart")).toBe(false);
    expect(isPublicApiPath("/api/projects/foo/runners/bar/logs")).toBe(false);
    expect(isPublicApiPath("/api/projects/foo/run-configs")).toBe(false);
    expect(isPublicApiPath("/api/projects/foo/run-configs/cid")).toBe(false);
  });

  test("does NOT bypass /preview/seal-cookie (host-page Bearer POST)", () => {
    expect(
      isPublicApiPath("/api/projects/foo/runners/bar/preview/seal-cookie"),
    ).toBe(false);
  });

  test("still bypasses the historical carve-outs", () => {
    expect(isPublicApiPath("/api/llama/config")).toBe(true);
    expect(isPublicApiPath("/api/bonobo-ui/asset/remoteEntry.js")).toBe(true);
    expect(isPublicApiPath("/api/system/auth-bootstrap-status")).toBe(true);
  });

  test("does not bypass unrelated /api paths", () => {
    expect(isPublicApiPath("/api/system/env")).toBe(false);
    expect(isPublicApiPath("/api/chat")).toBe(false);
    expect(isPublicApiPath("/api/projects")).toBe(false);
  });

  test("does not bypass a near-miss path (missing /preview segment)", () => {
    expect(isPublicApiPath("/api/projects/foo/runners/bar/previewer")).toBe(false);
    expect(isPublicApiPath("/projects/foo/runners/bar/preview/x")).toBe(false);
  });
});

describe("buildApp() — auth middleware integration", () => {
  test("preview proxy path without Bearer does NOT 401 from auth middleware", async () => {
    // Tool registration must run before the drift assertion path inside
    // buildApp's transitive imports. We don't call buildApp's siblings —
    // just construct the app.
    await import("../../tools/index.js");
    const { buildApp } = await import("../../bootstrap/app.js");
    const app = buildApp();
    const res = await app.request(
      "/api/projects/foo/runners/bar/preview/anything",
      { method: "GET" },
    );
    // Acceptable outcomes:
    //  - 404 (no such runner — preview handler reaches into the registry)
    //  - 401 with body { error: "preview token missing or invalid" } from the
    //    preview-token gate (NOT from the Bearer middleware)
    //  - 502 if the registry returned a non-running handle
    // Unacceptable: 401 with body { error: "Unauthorized" } (= Bearer rejection).
    if (res.status === 401) {
      const body = (await res.json()) as { error?: string };
      expect(body.error).not.toBe("Unauthorized");
    } else {
      expect([200, 404, 502]).toContain(res.status);
    }
  });

  test("sibling runner-start path WITHOUT Bearer is 401-from-auth", async () => {
    await import("../../tools/index.js");
    const { buildApp } = await import("../../bootstrap/app.js");
    const app = buildApp();
    const res = await app.request("/api/projects/foo/runners", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId: "anything" }),
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("Unauthorized");
  });
});
