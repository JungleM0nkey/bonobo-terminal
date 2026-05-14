import { probeOllama } from "./probe.js";
import type { CapabilityProvider } from "../types.js";
import type { CapabilityId } from "../../capabilities/types.js";

export const ollamaProvider: CapabilityProvider = {
  id: "ollama",
  label: "Ollama",
  defaultPort: 11434,
  offers: ["chat", "vision-input", "embeddings", "tool-loop"],
  meta: { docsUrl: "https://github.com/ollama/ollama" },
  probe: probeOllama,
  async listResources(_handle, _capability: CapabilityId) {
    // Filled in by PB-5 (modelTags).
    return [];
  },
  client(_handle, _capability, _binding) {
    // Filled in by PB-6..PB-9.
    throw new Error("Ollama clients not implemented yet (Phase B in progress)");
  },
};
