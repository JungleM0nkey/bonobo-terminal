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

// === Vector store ===
export interface VectorStoreClient {
  /** Idempotent collection creation. Existing collection with same vector
   *  size is a no-op. Different vector size throws. */
  ensureCollection(name: string, vectorSize: number, distance?: "Cosine" | "Dot" | "Euclid"): Promise<void>;

  upsert(collection: string, points: Array<{
    id: string;
    vector: number[];
    payload?: Record<string, unknown>;
  }>): Promise<void>;

  search(collection: string, vector: number[], options: {
    limit: number;
    filter?: { must?: Array<{ key: string; match: { value: unknown } }> };
  }): Promise<Array<{ id: string; score: number; payload?: Record<string, unknown> }>>;

  delete(collection: string, ids: string[]): Promise<void>;

  /** Optional read; returns null on any failure. Stat shape matches today's
   *  CollectionStats (vectorsCount). */
  stats(collection: string): Promise<{ vectorsCount: number } | null>;
}

// === Full-text search ===
export interface SearchIndexClient {
  /** Idempotent index creation; returns the existing index unchanged. */
  ensureIndex(name: string, primaryKey?: string): Promise<void>;

  upsertDocuments(index: string, documents: Array<Record<string, unknown>>): Promise<void>;

  search(index: string, query: string, options?: {
    limit?: number;
    attributesToHighlight?: string[];
  }): Promise<Array<{ id: string; score: number; document: Record<string, unknown>; highlights?: Record<string, string> }>>;

  delete(index: string, ids: string[]): Promise<void>;
}

// === Web fetch ===
export interface WebFetchResult {
  url: string;
  markdown: string;
  html?: string;
  title?: string;
  metadata?: Record<string, unknown>;
}

export interface WebFetchClient {
  /** Single-URL fetch returning extracted markdown + metadata. */
  fetch(url: string, options?: { timeoutMs?: number }): Promise<WebFetchResult>;

  /** Multi-page crawl. depth + maxPages bound the walk. Returns one result
   *  per page successfully fetched. */
  crawl(startUrl: string, options: { depth: number; maxPages: number }): Promise<WebFetchResult[]>;
}

// === Video generation ===
export interface VideoGenJob {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  progress?: { current: number; total: number; stage?: string };
  output?: { url: string; format: string };
  error?: string;
}

export interface VideoGenClient {
  /** Submit a generation job. Returns immediately with the job id; caller
   *  polls via getJob(id) for completion. */
  submit(workflow: Record<string, unknown>): Promise<{ jobId: string }>;

  /** Poll job status. */
  getJob(jobId: string): Promise<VideoGenJob>;

  /** Cancel a running job (best effort). */
  cancel?(jobId: string): Promise<void>;
}

// === Media download ===
export interface MediaDownloadClient {
  /** Submit a URL for download. The server queues the job; returns the
   *  queue entry id. Use getJob(id) to poll status; the file lands on
   *  the configured download host's filesystem, not the local one. */
  submit(url: string, options?: { format?: string; quality?: string }): Promise<{ jobId: string }>;

  getJob(jobId: string): Promise<{
    id: string;
    status: "pending" | "downloading" | "completed" | "failed";
    filename?: string;
    error?: string;
  }>;
}
