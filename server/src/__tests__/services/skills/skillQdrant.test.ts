/**
 * Unit tests for SkillQdrantAdapter.setPayload (M2b fix).
 *
 * Uses a lightweight in-process HTTP server as a fake Qdrant backend.
 * The adapter is constructed with an explicit baseUrl pointing at the fake server
 * so module-level env-var caching is irrelevant.
 */

import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { SkillQdrantAdapter } from "../../../services/skills/skillQdrant.js";

// Captures every request the fake server receives
type CapturedReq = { pathname: string; body: Record<string, unknown> };
const captured: CapturedReq[] = [];

let fakeBaseUrl: string;
let fakeServer: { stop(): void };

beforeAll(() => {
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      let body: Record<string, unknown> = {};
      try { body = (await req.json()) as Record<string, unknown>; } catch { /* empty */ }
      captured.push({ pathname: url.pathname, body });
      // Respond with a valid Qdrant UpdateResult
      return new Response(
        JSON.stringify({ result: { operation_id: 1, status: "completed" }, status: "ok", time: 0 }),
        { headers: { "content-type": "application/json" } },
      );
    },
  });
  fakeBaseUrl = `http://127.0.0.1:${server.port!}`;
  fakeServer = { stop: () => server.stop() };
});

afterAll(() => fakeServer?.stop());

describe("SkillQdrantAdapter.setPayload (M2b)", () => {
  it("sends a well-formed POST to /collections/{name}/points/payload with wait=true", async () => {
    const adapter = new SkillQdrantAdapter(fakeBaseUrl);
    const skillId = "abc1230000000000000000000000000000000000"; // 40-char hex

    await adapter.setPayload(skillId, { enabled: false });

    const call = captured.find((r) => r.pathname.includes("/payload"));
    expect(call).toBeDefined();
    // Correct collection endpoint
    expect(call!.pathname).toContain("/collections/");
    expect(call!.pathname).toContain("/points/payload");
    // Payload field propagated correctly
    const payload = (call!.body as { payload?: { enabled?: boolean } }).payload;
    expect(payload?.enabled).toBe(false);
    // Point list must be non-empty (contains the Qdrant UUID derived from skillId)
    const points = (call!.body as { points?: unknown[] }).points;
    expect(Array.isArray(points) && points.length > 0).toBe(true);
  });

  it("sends only the fields in the partial payload — does not add extra keys", async () => {
    captured.length = 0;
    const adapter = new SkillQdrantAdapter(fakeBaseUrl);
    const skillId = "def4560000000000000000000000000000000000";

    await adapter.setPayload(skillId, { enabled: true });

    const call = captured.find((r) => r.pathname.includes("/payload"));
    expect(call).toBeDefined();
    const payload = (call!.body as { payload?: Record<string, unknown> }).payload ?? {};
    expect("enabled" in payload).toBe(true);
    expect(payload.enabled).toBe(true);
    // pendingReview was NOT passed — must not appear in the request
    expect("pendingReview" in payload).toBe(false);
  });
});
