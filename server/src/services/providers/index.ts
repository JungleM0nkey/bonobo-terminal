// Side-effect imports register providers on module load. Order does not
// matter; the registry throws on duplicate id.

import "./_test-stub/index.js"; // remove in Phase B when real providers land

export { registerProvider, getProvider, listProviders } from "./registry.js";
export type {
  CapabilityProvider,
  ServiceHandle,
  ProbeResult,
  ResourceDescriptor,
  AuthSpec,
  CapabilityClient,
} from "./types.js";
