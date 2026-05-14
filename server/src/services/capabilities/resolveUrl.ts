import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import type { CapabilityId } from "./types.js";

/**
 * Resolve the HTTP base URL for a bound capability via the runtime stores.
 *
 * Returns null when:
 *   - subsystem not initialized (getCapabilitiesRuntime throws)
 *   - capability is unbound
 *   - bound host or service is missing
 *
 * Consumers fall back to env vars / defaults when this returns null.
 *
 * The resolution is intentionally lazy: every call walks the live binding +
 * host stores, so a binding flip (or env-bootstrap during boot) is picked up
 * on the very next call. This lets module-load-time config (e.g.
 * knowledgeConfig) avoid being frozen against `MELMBOX_HOST` before
 * initCapabilities has populated the stores.
 */
export function resolveCapabilityBaseUrl(capability: CapabilityId): string | null {
  let rt: ReturnType<typeof getCapabilitiesRuntime>;
  try {
    rt = getCapabilitiesRuntime();
  } catch {
    return null;
  }
  const binding = rt.bindings.get(capability);
  if (!binding) return null;
  const host = rt.hosts.get(binding.hostId);
  if (!host) return null;
  const service = host.services.find((s) => s.providerId === binding.providerId);
  if (!service) return null;
  return `http://${host.hostname}:${service.port}`;
}
