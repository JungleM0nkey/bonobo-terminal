import type { CapabilityProvider } from "./types.js";

const PROVIDERS = new Map<string, CapabilityProvider>();

export function registerProvider(provider: CapabilityProvider): void {
  if (PROVIDERS.has(provider.id)) {
    throw new Error(`Provider "${provider.id}" already registered`);
  }
  PROVIDERS.set(provider.id, provider);
}

export function getProvider(id: string): CapabilityProvider | undefined {
  return PROVIDERS.get(id);
}

export function listProviders(): CapabilityProvider[] {
  return Array.from(PROVIDERS.values());
}

/** Test-only. Do not call from production code. */
export function _resetProvidersForTesting(): void {
  PROVIDERS.clear();
}
