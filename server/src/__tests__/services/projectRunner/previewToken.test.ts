import { describe, test, expect } from "bun:test";
import { validatePreviewToken, sealCookieHeader } from "../../../services/projectRunner/previewToken.js";

describe("validatePreviewToken", () => {
  const handle = { rid: "r1", previewToken: "secret-hex" } as any;

  test("accepts cookie carrier", () => {
    const req = new Request("http://x/preview/", { headers: { cookie: "bonobo_preview_r1=secret-hex" } });
    expect(validatePreviewToken(req, handle)).toBe(true);
  });

  test("accepts query-param carrier", () => {
    const req = new Request("http://x/preview/?previewToken=secret-hex");
    expect(validatePreviewToken(req, handle)).toBe(true);
  });

  test("rejects wrong token", () => {
    const req = new Request("http://x/preview/?previewToken=wrong");
    expect(validatePreviewToken(req, handle)).toBe(false);
  });

  test("rejects missing token", () => {
    const req = new Request("http://x/preview/");
    expect(validatePreviewToken(req, handle)).toBe(false);
  });

  test("constant-time compare: lengths differ → false, no exception", () => {
    const req = new Request("http://x/preview/?previewToken=x");
    expect(validatePreviewToken(req, handle)).toBe(false);
  });
});

describe("sealCookieHeader", () => {
  const handle = { rid: "r1", previewToken: "secret-hex" } as any;

  test("omits Secure flag over plain HTTP (#9)", () => {
    const req = new Request("http://bonobo.local/api/projects/p/runners/r1/preview/seal-cookie", { method: "POST" });
    const header = sealCookieHeader(req, handle, "p");
    expect(header).toContain("bonobo_preview_r1=secret-hex");
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Strict");
    expect(header).not.toContain("Secure");
  });

  test("sets Secure flag over HTTPS request (#9)", () => {
    const req = new Request("https://bonobo.example/api/projects/p/runners/r1/preview/seal-cookie", { method: "POST" });
    const header = sealCookieHeader(req, handle, "p");
    expect(header).toContain("; Secure");
  });

  test("sets Secure flag when X-Forwarded-Proto is https (#9)", () => {
    const req = new Request("http://bonobo.local/api/projects/p/runners/r1/preview/seal-cookie", {
      method: "POST",
      headers: { "x-forwarded-proto": "https" },
    });
    const header = sealCookieHeader(req, handle, "p");
    expect(header).toContain("; Secure");
  });

  test("omits Secure flag when X-Forwarded-Proto is http (#9)", () => {
    const req = new Request("https://bonobo.example/api/projects/p/runners/r1/preview/seal-cookie", {
      method: "POST",
      headers: { "x-forwarded-proto": "http" },
    });
    const header = sealCookieHeader(req, handle, "p");
    expect(header).not.toContain("Secure");
  });
});
