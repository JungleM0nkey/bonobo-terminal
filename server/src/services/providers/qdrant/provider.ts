import { probeQdrant } from "./probe.js";
import { qdrantVectorStoreClient } from "./clients/vectorStore.js";
import type { CapabilityProvider, CapabilityClient, ServiceHandle } from "../types.js";
import type { CapabilityId, BindingRecord } from "../../capabilities/types.js";

export const qdrantProvider: CapabilityProvider = {
  id: "qdrant",
  label: "Qdrant",
  defaultPort: 6333,
  offers: ["vector-search"],
  meta: {
    docsUrl: "https://qdrant.tech/documentation/",
    iconKey: "vector-store",
    description: "Vector database for embeddings and semantic search.",
  },
  probe: probeQdrant,
  async listResources() {
    return [];
  },
  client<C extends CapabilityId>(handle: ServiceHandle, capability: C, _binding: BindingRecord): CapabilityClient<C> {
    if (capability !== "vector-store") {
      throw new Error(`Qdrant provider does not implement capability "${capability}"`);
    }
    return qdrantVectorStoreClient(handle) as CapabilityClient<C>;
  },
};
