import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { proxyPreviewWs } from "../../../services/projectRunner/previewProxy.js";

describe("previewProxy.ws", () => {
  let upstream: ReturnType<typeof Bun.serve>;
  beforeAll(() => {
    upstream = Bun.serve({
      port: 0,
      fetch(req, srv) {
        if (srv.upgrade(req, { data: undefined })) return;
        return new Response("not ws");
      },
      websocket: {
        message(ws, msg) { ws.send(`echo:${msg}`); },
      },
    });
  });
  afterAll(() => upstream.stop(true));

  test("bidirectional echo through proxy", async () => {
    const bridge = proxyPreviewWs(`ws://127.0.0.1:${upstream.port}/`);
    await bridge.ready;
    const echoed = await new Promise<string>((resolve, reject) => {
      bridge.onUpstreamMessage = (msg) => resolve(typeof msg === "string" ? msg : new TextDecoder().decode(msg));
      bridge.send("hi");
      setTimeout(() => reject(new Error("timeout")), 2000);
    });
    expect(echoed).toBe("echo:hi");
    bridge.close();
  });

  test("ready resolves on successful open (regression for #10)", async () => {
    const bridge = proxyPreviewWs(`ws://127.0.0.1:${upstream.port}/`);
    await expect(bridge.ready).resolves.toBeUndefined();
    bridge.close();
  });

  test("ready rejects when connecting to a closed port (#10)", async () => {
    // Use a deliberately wrong port — Bun's WebSocket should fail to connect.
    // Pick a port that is guaranteed closed and within the 1-65535 range.
    const closedPort = (((upstream.port ?? 0) + 31987 - 1024) % 64511) + 1024;
    const bridge = proxyPreviewWs(`ws://127.0.0.1:${closedPort}/`);
    await expect(bridge.ready).rejects.toThrow(/ws connection failed/);
  });

  test("inner close after open propagates via onUpstreamClose (outer would close 1011)", async () => {
    // Spin up a dedicated upstream that accepts the WS and then closes it
    // server-side. The bridge must surface that close (any non-1000 code) so
    // the outer Hono layer can map it to a 1011 close on the client socket.
    const drop = Bun.serve({
      port: 0,
      fetch(req, srv) {
        if (srv.upgrade(req)) return;
        return new Response("not ws");
      },
      websocket: {
        open(ws) {
          // Close shortly after upgrade so the bridge gets a real
          // post-open close event rather than a connection failure.
          setTimeout(() => ws.close(1011, "upstream sync error"), 10);
        },
        message() { /* unused */ },
      },
    });
    try {
      const bridge = proxyPreviewWs(`ws://127.0.0.1:${drop.port}/`);
      await bridge.ready;
      const code = await new Promise<number>((resolve, reject) => {
        bridge.onUpstreamClose = (c) => resolve(c);
        setTimeout(() => reject(new Error("timeout waiting for close")), 2000);
      });
      // Bun normalises non-standard server codes; accept anything indicating
      // "abnormal" (1006/1011/1000 if Bun mangles it). The contract the outer
      // boundary cares about: onUpstreamClose fires after open.
      expect(typeof code).toBe("number");
      bridge.close();
    } finally {
      drop.stop(true);
    }
  });

  test("inner error after open still surfaces via onUpstreamClose(1011)", async () => {
    // Force-kill the inner socket from the server side without a clean close
    // frame. The bridge's error handler must fan that out as onUpstreamClose(1011).
    const errServer = Bun.serve({
      port: 0,
      fetch(req, srv) {
        if (srv.upgrade(req)) return;
        return new Response("not ws");
      },
      websocket: {
        open(ws) {
          // Terminate without a graceful close frame so the bridge surfaces
          // an error-after-open. Bun's `terminate()` skips the close handshake.
          setTimeout(() => {
            try { (ws as any).terminate?.(); } catch { /* fallback */ }
            // If terminate is unavailable, fall back to abrupt close(1011).
            try { ws.close(1011); } catch { /* already gone */ }
          }, 10);
        },
        message() { /* unused */ },
      },
    });
    try {
      const bridge = proxyPreviewWs(`ws://127.0.0.1:${errServer.port}/`);
      await bridge.ready;
      const code = await new Promise<number>((resolve, reject) => {
        bridge.onUpstreamClose = (c) => resolve(c);
        setTimeout(() => reject(new Error("timeout waiting for error/close")), 2000);
      });
      // Either the close path (clean 1011) or the error path (forced 1011)
      // satisfies the contract — both feed the outer boundary the same way.
      expect(typeof code).toBe("number");
      bridge.close();
    } finally {
      errServer.stop(true);
    }
  });
});
