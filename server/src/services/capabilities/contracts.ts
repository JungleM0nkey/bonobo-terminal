// Capability client contracts. Each interface is the typed surface that
// concrete provider clients (services/providers/*) MUST implement when the
// provider's offers union qualifies it for the matching capability.

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** A tool call surfaced by the chat client from the upstream LLM. The shape
 *  mirrors OpenAI / Ollama tool-call format: function name + JSON-string
 *  arguments + provider-assigned id (so multiple parallel calls can be
 *  correlated with their results). */
export interface ChatToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    /** JSON-encoded string; callers JSON.parse it. */
    arguments: string;
  };
}

export interface ChatResult {
  content: string;
  finishReason: "stop" | "length" | "abort" | "error" | "tool_calls";
  /** Present when the model decided to invoke tools rather than emit a final
   *  message. Empty/absent on a plain text completion. */
  toolCalls?: ChatToolCall[];
}

export interface VisionClient {
  /** Analyze the image at imagePath using the given prompt.
   *  Returns the assistant text on success, or null on failure (the caller
   *  surfaces a CapabilityOfflineError or graceful fallback). */
  analyze(
    input: { imagePath: string; prompt: string; maxTokens?: number },
    signal?: AbortSignal,
  ): Promise<string | null>;
}

export interface SummarizeClient {
  /** Compress the messages into a single summary string. */
  summarize(
    messages: ChatMessage[],
    options?: { maxTokens?: number; temperature?: number },
    signal?: AbortSignal,
  ): Promise<string>;
}

export interface EmbedResult {
  vector: Float32Array;
  dim: number;
}

export interface EmbedClient {
  /** Embed a single string. Batch embed is deferred to Phase D. */
  embed(text: string, signal?: AbortSignal): Promise<EmbedResult>;
}

export interface ChatClient {
  /** Generic chat completion. Used by the research-agent capability and as
   *  the dispatch target for less-specialised provider use cases. */
  chat(
    messages: ChatMessage[],
    options?: { maxTokens?: number; temperature?: number; stopWhen?: (chunk: string) => boolean },
    signal?: AbortSignal,
  ): Promise<ChatResult>;
}
