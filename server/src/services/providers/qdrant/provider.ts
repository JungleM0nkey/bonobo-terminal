import { probeQdrant } from "./probe.js";
import { qdrantVectorStoreClient } from "./clients/vectorStore.js";
import type { CapabilityProvider, CapabilityClient } from "../types.js";
import type { CapabilityId } from "../../capabilities/types.js";

export const qdrantProvider: CapabilityProvider = {
  id: "qdrant",
  label: "Qdrant",
  defaultPort: 6333,
  offers: ["vector-search"],
  meta: { docsUrl: "https://qdrant.tech/documentation/" },
  probe: probeQdrant,
  async listResources() {
    return [];
  },
  client<C extends CapabilityId>(handle, capability: C, _binding): CapabilityClient<C> {
    if (capability !== "vector-store") {
      throw new Error(`Qdrant provider does not implement capability "${capability}"`);
    }
    return qdrantVectorStoreClient(handle) as CapabilityClient<C>;
  },
};
