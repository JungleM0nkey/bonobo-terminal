import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { proxyPreviewWs } from "../../../services/projectRunner/previewProxy.js";

describe("previewProxy.ws", () => {
  let upstream: ReturnType<typeof Bun.serve>;
  beforeAll(() => {
    upstream = Bun.serve({
      port: 0,
      fetch(req, srv) {
        if (srv.upgrade(req)) return;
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
});
