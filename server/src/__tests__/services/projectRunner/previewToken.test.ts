import { describe, test, expect } from "bun:test";
import { validatePreviewToken } from "../../../services/projectRunner/previewToken.js";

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
