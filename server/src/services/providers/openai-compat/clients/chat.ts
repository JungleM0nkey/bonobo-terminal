import type { ChatClient, ChatMessage, ChatResult } from "../../../capabilities/contracts.js";
import { providerFetch, ProviderRequestError } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const REQUEST_TIMEOUT_MS = 90_000;

interface ChatCompletionMessage {
  content?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}
interface ChatCompletionResponse {
  choices?: Array<{
    message?: ChatCompletionMessage;
    finish_reason?: string;
  }>;
}

function mapFinish(reason: string | undefined): ChatResult["finishReason"] {
  switch (reason) {
    case "stop": return "stop";
    case "length": return "length";
    case "abort": return "abort";
    case "tool_calls": return "tool_calls";
    default: return "error";
  }
}

export function openaiCompatChatClient(
  handle: ServiceHandle,
  options: { model: string },
): ChatClient {
  return {
    async chat(messages: ChatMessage[], reqOptions, signal): Promise<ChatResult> {
      try {
        const data = await providerFetch<ChatCompletionResponse>(
          handle,
          "/v1/chat/completions",
          {
            method: "POST",
            body: JSON.stringify({
              model: options.model,
              messages,
              stream: false,
              temperature: reqOptions?.temperature ?? 0.7,
              max_tokens: reqOptions?.maxTokens ?? 1024,
            }),
            signal,
          },
          { timeoutMs: REQUEST_TIMEOUT_MS },
        );
        const choice = data.choices?.[0];
        const message = choice?.message;
        const toolCalls = message?.tool_calls?.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: { name: tc.function.name, arguments: tc.function.arguments },
        }));
        return {
          content: message?.content?.trim() ?? "",
          finishReason: mapFinish(choice?.finish_reason),
          toolCalls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
        };
      } catch (err) {
        if (err instanceof ProviderRequestError) {
          return { content: "", finishReason: "error" };
        }
        throw err;
      }
    },
  };
}
