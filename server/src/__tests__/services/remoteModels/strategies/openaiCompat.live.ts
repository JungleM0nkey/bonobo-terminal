/**
 * Live integration test for OpenAICompatStrategy against Synthetic.
 *
 * The `.live.` infix evades Bun's `.test.`/`.spec.` auto-discovery — this
 * file ONLY runs via `bun run test:live`. Default `bun test` skips it.
 *
 * Requirements:
 *   - `SYNTHETIC_API_KEY` must be set in the env (we throw loudly in
 *     `beforeAll` if not — silent skips on integration tests are how the
 *     April 2026 expand-param bug shipped to main).
 *   - Synthetic API must be reachable; failures here are real signal.
 *
 * Each test has a 15-second timeout because Synthetic's catalog can run
 * 1-3 seconds on a cold path.
 */
import { describe, it, expect, beforeAll } from "bun:test";
import { RemoteModelSchema } from "@bonobo/shared-schemas";
import { OpenAICompatStrategy } from "../../../../services/remoteModels/strategies/openaiCompat.js";

const TIMEOUT_MS = 15_000;

const SYNTHETIC_CONFIG = {
  providerId: "synthetic" as const,
  baseUrl: "https://api.synthetic.new/openai/v1",
  quotaUrl: "https://api.synthetic.new/v2/quotas",
};

let apiKey: string;

beforeAll(() => {
  const key = process.env.SYNTHETIC_API_KEY;
  if (!key || key.length === 0) {
    throw new Error(
      "openaiCompat.live: SYNTHETIC_API_KEY is unset — refusing to silently skip. " +
        "Export it before running `bun run test:live`.",
    );
  }
  apiKey = key;
});

describe("OpenAICompatStrategy (live, Synthetic)", () => {
  it(
    "fetchCatalog returns at least one model and every row passes RemoteModelSchema.parse",
    async () => {
      const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
      const result = await strat.fetchCatalog(apiKey);

      expect(result.upstream).toBe("live");
      expect(result.models.length).toBeGreaterThan(0);
      for (const model of result.models) {
        // Throws on drift — stack trace pinpoints the offending field.
        RemoteModelSchema.parse(model);
        expect(model.providerId).toBe("synthetic");
        expect(model.modelId.startsWith("hf:")).toBe(false); // normalized
        expect(model.capabilitySource).toBe("provider");
      }
    },
    TIMEOUT_MS,
  );

  it(
    "probeConnectivity returns ok:true and a quota object",
    async () => {
      const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
      const result = await strat.probeConnectivity(apiKey);
      expect(result.ok).toBe(true);
      // quota fields may be null (limit unknown) but the object should exist.
      expect(result.quota).toBeDefined();
    },
    TIMEOUT_MS,
  );
});
