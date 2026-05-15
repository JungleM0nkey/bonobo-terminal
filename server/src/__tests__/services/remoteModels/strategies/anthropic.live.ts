/**
 * AnthropicStrategy — live integration test.
 *
 * Hits the real https://api.anthropic.com endpoint. Requires
 * `ANTHROPIC_API_KEY` to be set; throws loudly in `beforeAll` otherwise so
 * the failure is obvious in CI / `bun run test:live`.
 *
 * Filename uses the `.live.ts` infix to evade Bun's `.test.ts`/`.spec.ts`
 * auto-discovery — these tests run only via `bun run test:live`.
 */

import { beforeAll, describe, expect, it } from "bun:test";
import { AnthropicStrategy } from "../../../../services/remoteModels/strategies/anthropic.js";

const API_KEY = process.env.ANTHROPIC_API_KEY;
const TIMEOUT_MS = 15_000;

beforeAll(() => {
  if (!API_KEY) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set — Anthropic live tests require a real key. " +
        "Run via `bun run test:live` with the env var exported.",
    );
  }
});

describe("AnthropicStrategy live", () => {
  it(
    "fetchCatalog returns the static snapshot (Anthropic has no /v1/models listing)",
    async () => {
      const strategy = new AnthropicStrategy();
      const result = await strategy.fetchCatalog(API_KEY ?? null);
      expect(result.upstream).toBe("static-fallback");
      expect(result.models.length).toBeGreaterThanOrEqual(5);
      const ids = result.models.map((m) => m.modelId);
      expect(ids).toContain("claude-opus-4-7");
    },
    TIMEOUT_MS,
  );

  it(
    "probeConnectivity succeeds with a real key (404 from /v1/models is the success signal)",
    async () => {
      const strategy = new AnthropicStrategy();
      const probe = await strategy.probeConnectivity(API_KEY!);
      expect(probe.ok).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "probeConnectivity rejects an obviously bad key with reason:'Invalid API key'",
    async () => {
      const strategy = new AnthropicStrategy();
      const probe = await strategy.probeConnectivity("sk-ant-INVALID");
      expect(probe.ok).toBe(false);
      expect(probe.reason).toContain("Invalid API key");
    },
    TIMEOUT_MS,
  );
});
