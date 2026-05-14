import { readFile } from "node:fs/promises";
import type { VisionClient } from "../../../capabilities/contracts.js";
import { providerFetch, ProviderRequestError } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const REQUEST_TIMEOUT_MS = 30_000;

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
};
function detectMime(path: string): string {
  return MIME_BY_EXT[path.split(".").pop()?.toLowerCase() ?? ""] ?? "image/png";
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
}

export function openaiCompatVisionClient(
  handle: ServiceHandle,
  options: { model: string },
): VisionClient {
  return {
    async analyze({ imagePath, prompt, maxTokens = 1024 }, signal) {
      let dataUrl: string;
      try {
        const buf = await readFile(imagePath);
        dataUrl = `data:${detectMime(imagePath)};base64,${buf.toString("base64")}`;
      } catch {
        return null;
      }
      try {
        const data = await providerFetch<ChatCompletionResponse>(
          handle,
          "/v1/chat/completions",
          {
            method: "POST",
            body: JSON.stringify({
              model: options.model,
              messages: [
                {
                  role: "user",
                  content: [
                    { type: "text", text: prompt },
                    { type: "image_url", image_url: { url: dataUrl } },
                  ],
                },
              ],
              stream: false,
              temperature: 0.3,
              max_tokens: maxTokens,
            }),
            signal,
          },
          { timeoutMs: REQUEST_TIMEOUT_MS },
        );
        return data.choices?.[0]?.message?.content?.trim() ?? null;
      } catch (err) {
        if (err instanceof ProviderRequestError) return null;
        return null;
      }
    },
  };
}
