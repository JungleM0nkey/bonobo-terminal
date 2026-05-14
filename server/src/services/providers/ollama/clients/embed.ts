import type { EmbedClient, EmbedResult } from "../../../capabilities/contracts.js";
import { providerFetch, ProviderRequestError } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const REQUEST_TIMEOUT_MS = 10_000;

interface EmbeddingsResponse {
  data?: Array<{ embedding: number[]; index?: number }>;
}

export function ollamaEmbedClient(
  handle: ServiceHandle,
  options: { model: string },
): EmbedClient {
  return {
    async embed(text: string, signal): Promise<EmbedResult> {
      const data = await providerFetch<EmbeddingsResponse>(
        handle,
        "/v1/embeddings",
        {
          method: "POST",
          body: JSON.stringify({ model: options.model, input: text }),
          signal,
        },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
      const numbers = data.data?.[0]?.embedding;
      if (!numbers || numbers.length === 0) {
        throw new ProviderRequestError(500, "/v1/embeddings", "empty embedding");
      }
      return {
        vector: Float32Array.from(numbers),
        dim: numbers.length,
      };
    },
  };
}
