import { expect, it } from "bun:test";
import type { CapabilityProvider, ServiceHandle } from "../types.js";
import type { CapabilityId } from "../../capabilities/types.js";

export interface ConformanceScenario {
  capability: CapabilityId;
  /** Binding model id passed to provider.client(). */
  model?: string;
  /** A function that exercises the client and asserts the result. */
  exercise: (client: unknown) => Promise<void>;
}

export interface ConformanceOptions {
  /** Whether probe should succeed. */
  expectProbeOk: boolean;
  /** Scenarios — one per capability the provider can satisfy under this fixture. */
  scenarios: ConformanceScenario[];
}

export function runProviderConformance(
  provider: CapabilityProvider,
  buildHandle: () => ServiceHandle,
  options: ConformanceOptions,
): void {
  it(`probe: ${provider.id} -> ${options.expectProbeOk ? "ok" : "null"}`, async () => {
    const ac = new AbortController();
    const result = await provider.probe(buildHandle(), ac.signal);
    if (options.expectProbeOk) {
      expect(result).not.toBeNull();
      expect(result!.ok).toBe(true);
    } else {
      expect(result).toBeNull();
    }
  });

  for (const scenario of options.scenarios) {
    it(`client(${scenario.capability}): exercises declared offers`, async () => {
      const handle = buildHandle();
      const binding = {
        hostId: handle.hostId,
        providerId: provider.id,
        model: scenario.model,
      };
      const client = provider.client(handle, scenario.capability, binding);
      await scenario.exercise(client);
    });
  }
}
