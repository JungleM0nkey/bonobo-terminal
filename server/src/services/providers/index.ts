// Side-effect imports register providers on module load. Order does not
// matter; the registry throws on duplicate id.

import "./ollama/index.js";
import "./openai-compat/index.js";

export { registerProvider, getProvider, listProviders } from "./registry.js";
export type {
  CapabilityProvider,
  ServiceHandle,
  ProbeResult,
  ResourceDescriptor,
  AuthSpec,
  CapabilityClient,
} from "./types.js";
