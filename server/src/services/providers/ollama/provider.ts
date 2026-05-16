import { probeOllama } from "./probe.js";
import { listOllamaResources } from "./modelTags.js";
import { ollamaVisionClient } from "./clients/vision.js";
import { ollamaSummarizeClient } from "./clients/summarize.js";
import { ollamaEmbedClient } from "./clients/embed.js";
import { ollamaChatClient } from "./clients/chat.js";
import type { CapabilityProvider, CapabilityClient, ServiceHandle } from "../types.js";
import type { CapabilityId, BindingRecord } from "../../capabilities/types.js";

export const ollamaProvider: CapabilityProvider = {
  id: "ollama",
  label: "Ollama",
  defaultPort: 11434,
  offers: ["chat", "vision-input", "embeddings", "tool-loop"],
  meta: {
    docsUrl: "https://github.com/ollama/ollama",
    iconKey: "ollama",
    description: "Local model runner for chat, vision, and embeddings.",
  },
  probe: probeOllama,
  listResources: listOllamaResources,
  client<C extends CapabilityId>(handle: ServiceHandle, capability: C, binding: BindingRecord): CapabilityClient<C> {
    const model = binding.model;
    if (!model) {
      throw new Error(`Ollama provider requires a model on binding for capability "${capability}"`);
    }
    switch (capability) {
      case "vision":          return ollamaVisionClient(handle, { model }) as CapabilityClient<C>;
      case "summarize":
      case "summarize.fast":  return ollamaSummarizeClient(handle, { model }) as CapabilityClient<C>;
      case "embed":           return ollamaEmbedClient(handle, { model }) as CapabilityClient<C>;
      case "research":        return ollamaChatClient(handle, { model }) as CapabilityClient<C>;
      default:
        throw new Error(`Ollama provider does not implement capability "${capability}"`);
    }
  },
};
