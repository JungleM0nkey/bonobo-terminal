import { probeOpenAICompat } from "./probe.js";
import { openaiCompatChatClient } from "./clients/chat.js";
import { openaiCompatVisionClient } from "./clients/vision.js";
import type { CapabilityProvider, CapabilityClient, ServiceHandle } from "../types.js";
import type { CapabilityId, BindingRecord } from "../../capabilities/types.js";

export const openaiCompatProvider: CapabilityProvider = {
  id: "openai-compat",
  label: "OpenAI-compat HTTP API",
  defaultPort: 443,
  offers: ["chat", "vision-input", "tool-loop"],
  meta: {
    docsUrl: "https://platform.openai.com/docs/api-reference/chat",
    iconKey: "cloud-ai",
    description: "Any OpenAI-compatible HTTP chat API.",
  },
  probe: probeOpenAICompat,
  async listResources(_handle, _capability) {
    return [];
  },
  client<C extends CapabilityId>(handle: ServiceHandle, capability: C, binding: BindingRecord): CapabilityClient<C> {
    const model = binding.model;
    if (!model) {
      throw new Error(`openai-compat provider requires a model on binding for capability "${capability}"`);
    }
    switch (capability) {
      case "vision":   return openaiCompatVisionClient(handle, { model }) as CapabilityClient<C>;
      case "research": return openaiCompatChatClient(handle, { model }) as CapabilityClient<C>;
      case "summarize":
      case "summarize.fast":
        return openaiCompatChatClient(handle, { model }) as CapabilityClient<C>;
      default:
        throw new Error(`openai-compat provider does not implement capability "${capability}"`);
    }
  },
};
