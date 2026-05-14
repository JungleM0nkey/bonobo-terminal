import { readFile } from "node:fs/promises";
import type { VisionClient } from "../../../capabilities/contracts.js";
import { providerFetch, ProviderRequestError } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const REQUEST_TIMEOUT_MS = 60_000;

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

function detectMime(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "image/png";
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: { content?: string };
    finish_reason?: string;
  }>;
}

export function ollamaVisionClient(
  handle: ServiceHandle,
  options: { model: string },
): VisionClient {
  return {
    async analyze({ imagePath, prompt, maxTokens = 1024 }, signal) {
      let base64: string;
      let mime: string;
      try {
        const buf = await readFile(imagePath);
        base64 = buf.toString("base64");
        mime = detectMime(imagePath);
      } catch {
        return null;
      }
      const dataUrl = `data:${mime};base64,${base64}`;
      const body = {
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
      };
      try {
        const data = await providerFetch<ChatCompletionResponse>(
          handle,
          "/v1/chat/completions",
          { method: "POST", body: JSON.stringify(body), signal },
          { timeoutMs: REQUEST_TIMEOUT_MS },
        );
        const content = data.choices?.[0]?.message?.content?.trim() ?? "";
        return content || null;
      } catch (err) {
        if (err instanceof ProviderRequestError) return null;
        return null;
      }
    },
  };
}
