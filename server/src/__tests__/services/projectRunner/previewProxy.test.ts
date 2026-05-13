import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { proxyPreviewHttp } from "../../../services/projectRunner/previewProxy.js";

describe("previewProxy.http", () => {
  let upstream: ReturnType<typeof Bun.serve>;
  beforeAll(() => {
    upstream = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/has-cookie") return new Response("ok", { headers: { "Set-Cookie": "leak=1" } });
        if (url.pathname === "/has-csp") return new Response("ok", { headers: { "Content-Security-Policy": "default-src 'self'" } });
        return new Response(`echo:${url.pathname}`, { headers: { "X-Echo-Auth": req.headers.get("authorization") ?? "" } });
      },
    });
  });
  afterAll(() => upstream.stop(true));

  const handle = (rid: string) => ({ rid, port: upstream.port, status: "running", previewToken: "tok" } as any);

  test("authenticated request is forwarded; auth header stripped; response has sandbox CSP", async () => {
    const req = new Request(`http://bonobo/api/projects/p/runners/r/preview/foo?previewToken=tok`, {
      headers: { authorization: "Bearer X", cookie: "bonobo_preview_r=tok" },
    });
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/foo");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("echo:/foo");
    expect(res.headers.get("X-Echo-Auth") ?? "").toBe("");                 // stripped upstream (Bun drops empty-value headers)
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("content-security-policy")).not.toContain("allow-same-origin");
  });

  test("strips upstream Set-Cookie", async () => {
    const req = new Request(`http://bonobo/.../preview/has-cookie?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/has-cookie");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("strips upstream CSP", async () => {
    const req = new Request(`http://bonobo/.../preview/has-csp?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/has-csp");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("content-security-policy")).not.toContain("default-src");
  });

  test("missing token → 401", async () => {
    const req = new Request(`http://bonobo/.../preview/foo`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/foo");
    expect(res.status).toBe(401);
  });

  test("runner not running → 502", async () => {
    const stoppedHandle = { ...handle("r"), status: "exited" } as any;
    const req = new Request(`http://bonobo/.../preview/foo?previewToken=tok`);
    const res = await proxyPreviewHttp(req, stoppedHandle, "p", "/foo");
    expect(res.status).toBe(502);
  });
});
