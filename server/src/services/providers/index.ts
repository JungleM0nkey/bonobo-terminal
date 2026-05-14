// Side-effect imports register providers on module load. Order does not
// matter; the registry throws on duplicate id.

import "./ollama/index.js";
import "./openai-compat/index.js";
import "./qdrant/index.js";
import "./meilisearch/index.js";
import "./crawl4ai/index.js";
import "./comfyui/index.js";
import "./metube/index.js";

export { registerProvider, getProvider, listProviders } from "./registry.js";
export type {
  CapabilityProvider,
  ServiceHandle,
  ProbeResult,
  ResourceDescriptor,
  AuthSpec,
  CapabilityClient,
} from "./types.js";
