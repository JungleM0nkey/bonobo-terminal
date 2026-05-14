import type { SummarizeClient, ChatMessage } from "../../../capabilities/contracts.js";
import { providerFetch, ProviderRequestError } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const REQUEST_TIMEOUT_MS = 30_000;

interface ChatCompletionResponse {
  choices?: Array<{
    message?: { content?: string };
    finish_reason?: string;
  }>;
}

export function ollamaSummarizeClient(
  handle: ServiceHandle,
  options: { model: string },
): SummarizeClient {
  return {
    async summarize(messages: ChatMessage[], reqOptions, signal) {
      const body = {
        model: options.model,
        messages,
        stream: false,
        temperature: reqOptions?.temperature ?? 0.3,
        max_tokens: reqOptions?.maxTokens ?? 512,
      };
      try {
        const data = await providerFetch<ChatCompletionResponse>(
          handle,
          "/v1/chat/completions",
          { method: "POST", body: JSON.stringify(body), signal },
          { timeoutMs: REQUEST_TIMEOUT_MS },
        );
        return data.choices?.[0]?.message?.content?.trim() ?? "";
      } catch (err) {
        if (err instanceof ProviderRequestError) return "";
        return "";
      }
    },
  };
}
