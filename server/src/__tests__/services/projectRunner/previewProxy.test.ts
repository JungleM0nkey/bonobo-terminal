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
        if (url.pathname === "/has-hsts") return new Response("ok", { headers: { "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload" } });
        if (url.pathname === "/has-xfo") return new Response("ok", { headers: { "X-Frame-Options": "DENY" } });
        if (url.pathname === "/redirect-absolute") {
          return new Response(null, { status: 302, headers: { "Location": `http://127.0.0.1:${upstream.port}/target?previewToken=tok&keep=1` } });
        }
        if (url.pathname === "/redirect-absolute-localhost") {
          return new Response(null, { status: 302, headers: { "Location": `http://localhost:${upstream.port}/target` } });
        }
        if (url.pathname === "/redirect-relative") {
          return new Response(null, { status: 302, headers: { "Location": "/next-page?foo=1&previewToken=tok" } });
        }
        if (url.pathname === "/redirect-external") {
          return new Response(null, { status: 302, headers: { "Location": "https://example.com/login" } });
        }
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

  test("strips upstream Strict-Transport-Security (#8)", async () => {
    const req = new Request(`http://bonobo/.../preview/has-hsts?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/has-hsts");
    expect(res.headers.get("strict-transport-security")).toBeNull();
  });

  test("strips upstream X-Frame-Options (#8)", async () => {
    const req = new Request(`http://bonobo/.../preview/has-xfo?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/has-xfo");
    expect(res.headers.get("x-frame-options")).toBeNull();
  });

  test("3xx with absolute upstream Location → rewritten to proxy path, previewToken stripped (#7)", async () => {
    const req = new Request(`http://bonobo/api/projects/p/runners/r/preview/redirect-absolute?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/redirect-absolute");
    expect(res.status).toBe(302);
    const loc = res.headers.get("location");
    expect(loc).toBe("/api/projects/p/runners/r/preview/target?keep=1");
    expect(loc).not.toContain("127.0.0.1");
    expect(loc).not.toContain("previewToken");
  });

  test("3xx with absolute upstream Location pointing at localhost → rewritten (#7)", async () => {
    const req = new Request(`http://bonobo/api/projects/p/runners/r/preview/redirect-absolute-localhost?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/redirect-absolute-localhost");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/api/projects/p/runners/r/preview/target");
  });

  test("3xx with relative Location → unchanged passthrough, previewToken stripped (#7)", async () => {
    const req = new Request(`http://bonobo/api/projects/p/runners/r/preview/redirect-relative?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/redirect-relative");
    expect(res.status).toBe(302);
    const loc = res.headers.get("location");
    expect(loc).toBe("/next-page?foo=1");
    expect(loc).not.toContain("previewToken");
  });

  test("3xx with external Location → passthrough, not rewritten (#7)", async () => {
    const req = new Request(`http://bonobo/api/projects/p/runners/r/preview/redirect-external?previewToken=tok`);
    const res = await proxyPreviewHttp(req, handle("r"), "p", "/redirect-external");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://example.com/login");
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
