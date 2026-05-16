import { describe, test, expect } from "bun:test";
import { observeBindOnPort } from "../../../services/projectRunner/bindProbe.js";

describe("observeBindOnPort", () => {
  test("returns true once a server starts listening on the port", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
    try {
      const result = await observeBindOnPort(server.port ?? 0, 5_000, 100);
      expect(result).toBe(true);
    } finally { server.stop(true); }
  });

  test("returns false within timeout if nothing binds", async () => {
    const result = await observeBindOnPort(1, 200, 50);   // unprivileged probe of port 1
    expect(result).toBe(false);
  });

  test("returns true if server is bound before probe starts", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
    try {
      const result = await observeBindOnPort(server.port ?? 0, 1_000, 50);
      expect(result).toBe(true);
    } finally { server.stop(true); }
  });
});
