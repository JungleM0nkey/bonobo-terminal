// Phase A placeholder. Registers a single provider whose `offers` covers
// every required offer in the capability registry so assertCapabilityCoverage
// passes. Phase B deletes this file and replaces it with `ollama/index.ts`.

import { registerProvider } from "../registry.js";
import type { CapabilityProvider } from "../types.js";

const stub: CapabilityProvider = {
  id: "_phase-a-stub",
  label: "Phase A stub (no real backend)",
  defaultPort: 0,
  offers: [
    "chat",
    "vision-input",
    "embeddings",
    "tool-loop",
    "vector-search",
    "text-search",
    "url-fetch",
    "video-gen",
    "media-download",
  ],
  meta: {},
  async probe() {
    return null;
  },
  async listResources() {
    return [];
  },
  client() {
    throw new Error("_phase-a-stub provider has no real client; this is Phase A scaffolding");
  },
};

registerProvider(stub);
