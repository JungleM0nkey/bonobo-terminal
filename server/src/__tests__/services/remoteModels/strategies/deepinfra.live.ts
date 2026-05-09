/**
 * DeepInfra strategy — live integration test.
 *
 * Hits the real https://api.deepinfra.com endpoints. Requires
 * `DEEPINFRA_API_KEY` to be set; throws loudly in `beforeAll` otherwise so
 * the failure is obvious in CI / `bun run test:live`.
 *
 * Filename uses the `.live.ts` infix to evade Bun's `.test.ts`/`.spec.ts`
 * auto-discovery — these tests run only via `bun run test:live`.
 */

import { beforeAll, describe, expect, it } from "bun:test";
import { DeepInfraStrategy } from "../../../../services/remoteModels/strategies/deepinfra.js";

const API_KEY = process.env.DEEPINFRA_API_KEY;
const TIMEOUT_MS = 15_000;

beforeAll(() => {
  if (!API_KEY) {
    throw new Error(
      "DEEPINFRA_API_KEY is not set — DeepInfra live tests require a real key. " +
        "Run via `bun run test:live` with the env var exported.",
    );
  }
});

describe(
  "DeepInfraStrategy live",
  () => {
    it("fetchCatalog returns multiple chat-eligible models", async () => {
      const strategy = new DeepInfraStrategy();
      const result = await strategy.fetchCatalog(API_KEY ?? null);
      expect(result.upstream).toBe("live");
      expect(result.warnings).toEqual([]);
      expect(result.models.length).toBeGreaterThanOrEqual(3);

      for (const model of result.models) {
        expect(model.providerId).toBe("deepinfra");
        expect(typeof model.modelId).toBe("string");
        expect(model.modelId.length).toBeGreaterThan(0);
        expect(model.capabilitySource).toBe("provider");
        expect(typeof model.capabilities.supportsVision).toBe("boolean");
        expect(typeof model.capabilities.supportsTools).toBe("boolean");
        expect(typeof model.capabilities.supportsThinking).toBe("boolean");
      }
    }, TIMEOUT_MS);

    it("fetchModelDetail returns capabilities for a known Llama model", async () => {
      const strategy = new DeepInfraStrategy();
      const detail = await strategy.fetchModelDetail(
        API_KEY ?? null,
        "meta-llama/Meta-Llama-3.1-8B-Instruct",
      );
      expect(detail).not.toBeNull();
      expect(detail!.capabilities.contextLength).not.toBeNull();
      expect(detail!.capabilities.contextLength!).toBeGreaterThan(0);
    }, TIMEOUT_MS);

    it(
      "probeConnectivity succeeds with the configured key",
      async () => {
        const strategy = new DeepInfraStrategy();
        const probe = await strategy.probeConnectivity(API_KEY!);
        expect(probe.ok).toBe(true);
      },
      TIMEOUT_MS,
    );
  },
);
