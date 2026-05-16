import { probeMeilisearch } from "./probe.js";
import { meilisearchSearchIndexClient } from "./clients/searchIndex.js";
import type { CapabilityProvider, CapabilityClient, ServiceHandle } from "../types.js";
import type { CapabilityId, BindingRecord } from "../../capabilities/types.js";

export const meilisearchProvider: CapabilityProvider = {
  id: "meilisearch",
  label: "Meilisearch",
  defaultPort: 7700,
  offers: ["text-search"],
  meta: {
    docsUrl: "https://www.meilisearch.com/docs/reference/api",
    iconKey: "search-index",
    description: "Fast typo-tolerant full-text search engine.",
  },
  probe: probeMeilisearch,
  async listResources() {
    return [];
  },
  client<C extends CapabilityId>(handle: ServiceHandle, capability: C, _binding: BindingRecord): CapabilityClient<C> {
    if (capability !== "search-index") {
      throw new Error(`Meilisearch provider does not implement capability "${capability}"`);
    }
    return meilisearchSearchIndexClient(handle) as CapabilityClient<C>;
  },
};
