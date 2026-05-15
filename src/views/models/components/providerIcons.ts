/**
 * Shared mapping from remote-provider identity → favicon URL.
 *
 * Two callers:
 *   - `ProviderAvatar.tsx` keys by `ProviderId` (the lowercase shared-schemas
 *     enum: `synthetic | deepinfra | minimax | anthropic`).
 *   - `ModelAvatar.tsx` only has access to `preset.provider`, which is the
 *     display name (`"Synthetic"`, `"DeepInfra"`, `"MiniMax"`, `"Anthropic"`).
 *
 * The map carries both keyings to avoid threading providerId through every
 * preset consumer. Duplication is shallow (4 + 4 entries) and the
 * alternative — exposing `providerId` on `ModelPreset` — would require
 * shared-schema and `@bonobo/ui` changes for cosmetics only.
 */

/** Domain used to derive the favicon URL via DuckDuckGo's icon proxy. */
export const PROVIDER_DOMAINS: Record<string, string> = {
  // Keyed by ProviderId (the lowercase Zod enum value).
  synthetic: "synthetic.new",
  deepinfra: "deepinfra.com",
  minimax: "minimax.io",
  anthropic: "anthropic.com",
  // Keyed by display name (what `preset.provider` carries).
  Synthetic: "synthetic.new",
  DeepInfra: "deepinfra.com",
  MiniMax: "minimax.io",
  Anthropic: "anthropic.com",
};

/** DuckDuckGo's favicon proxy — returns ~48px square favicons for any
 *  reachable domain with no API key. Clearbit 404s even on canonical
 *  domains so DDG is the more reliable public source. */
export function providerLogoUrl(domain: string): string {
  return `https://icons.duckduckgo.com/ip3/${domain}.ico`;
}

/** Resolve a favicon URL by ProviderId or display name. Returns null when
 *  the input doesn't match a known provider. */
export function providerLogoUrlFor(providerKey: string | undefined | null): string | null {
  if (!providerKey) return null;
  const domain = PROVIDER_DOMAINS[providerKey];
  return domain ? providerLogoUrl(domain) : null;
}
