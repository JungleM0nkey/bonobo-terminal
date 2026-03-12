import type { ChatMessage, ToolDefinition } from "../types/index.js";

/**
 * Structured error from LLM requests — carries HTTP status, rate limit info,
 * and whether the error came from a remote provider (enabling fallback logic).
 */
export class LLMError extends Error {
  status: number;
  retryAfter: number | null;
  isRateLimit: boolean;
  isRemote: boolean;

  constructor(opts: {
    message: string;
    status: number;
    retryAfter?: number | null;
    isRemote?: boolean;
  }) {
    super(opts.message);
    this.name = "LLMError";
    this.status = opts.status;
    this.retryAfter = opts.retryAfter ?? null;
    this.isRateLimit = opts.status === 429;
    this.isRemote = opts.isRemote ?? false;
  }
}

function validateLlmBaseUrl(url: string): string {
  const parsed = new URL(url);
  // Block cloud metadata and link-local addresses
  const blocked = ["169.254.169.254", "metadata.google.internal"];
  if (blocked.includes(parsed.hostname)) {
    throw new Error(`LLM_BASE_URL "${url}" targets a blocked address`);
  }
  return url;
}

export const LLM_BASE_URL = validateLlmBaseUrl(
  process.env.LLM_BASE_URL ?? "http://localhost:8080"
);

interface OpenAITool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatCompletionRequest {
  messages: ChatMessage[];
  model?: string;
  stream?: boolean;
  stream_options?: { include_usage: boolean };
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  min_p?: number;
  repeat_penalty?: number;
  seed?: number;
  tools?: OpenAITool[];
  grammar?: string;
}

export interface ChatCompletionOptions {
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  minP?: number;
  repeatPenalty?: number;
  seed?: number;
  tools?: ToolDefinition[];
  grammar?: string;
  /** When true, pass tools via OpenAI API body (native auto-parser).
   *  When false/undefined, tools are injected into the system prompt instead. */
  nativeToolCalling?: boolean;

  // --- Remote provider overrides ---
  /** Override LLM_BASE_URL for this request (e.g. Synthetic API). */
  baseUrl?: string;
  /** Authorization header value (e.g. "Bearer sk-..."). */
  authHeader?: string;
}

/** Convert internal ToolDefinition to OpenAI function-calling format. */
function toOpenAITools(tools: ToolDefinition[]): OpenAITool[] {
  return tools.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

/**
 * Proxy chat completion to ik_llama.cpp, returning the raw SSE Response.
 * The caller (chat route) pipes this to the client via StreamInterceptor.
 */
export async function streamChatCompletion(
  opts: ChatCompletionOptions
): Promise<Response> {
  const body: ChatCompletionRequest = {
    messages: opts.messages,
    model: opts.model ?? "default",
    stream: true,
    stream_options: { include_usage: true },
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 2048,
  };

  // Optional sampling parameters — only include when explicitly set
  if (opts.topP != null) body.top_p = opts.topP;
  if (opts.minP != null) body.min_p = opts.minP;
  if (opts.repeatPenalty != null) body.repeat_penalty = opts.repeatPenalty;
  if (opts.seed != null) body.seed = opts.seed;

  // When nativeToolCalling is enabled, pass tools via the OpenAI API body.
  // The auto-parser in llama-server (activated by --jinja) will handle format
  // conversion. When disabled, tools are injected into the system prompt and
  // parsed from XML in the content stream (see streamInterceptor.ts).
  if (opts.nativeToolCalling && opts.tools?.length) {
    body.tools = toOpenAITools(opts.tools);
  }

  if (opts.grammar) {
    body.grammar = opts.grammar;
  }

  // Remote baseUrl (e.g. "https://api.synthetic.new/v1") already includes the
  // version prefix; local LLM_BASE_URL (e.g. "http://localhost:8080") does not.
  const endpoint = opts.baseUrl
    ? `${opts.baseUrl}/chat/completions`
    : `${LLM_BASE_URL}/v1/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.authHeader) headers["Authorization"] = opts.authHeader;

  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    const retryAfterRaw = response.headers.get("Retry-After");
    const retryAfterParsed = retryAfterRaw ? parseInt(retryAfterRaw, 10) : NaN;
    const retryAfter = Number.isFinite(retryAfterParsed) ? retryAfterParsed : null;
    const isRemote = !!opts.baseUrl;
    if (isRemote) {
      console.error(`[llm] Remote API error ${response.status}: ${text.slice(0, 500)}`);
    }
    throw new LLMError({
      message: isRemote
        ? `Remote API error (${response.status})`
        : `LLM server error ${response.status}: ${text.slice(0, 200)}`,
      status: response.status,
      retryAfter,
      isRemote,
    });
  }

  return response;
}

/**
 * Non-streaming completion (for tool result follow-ups, etc.)
 */
export async function chatCompletion(
  opts: ChatCompletionOptions
): Promise<Record<string, unknown>> {
  const body: ChatCompletionRequest = {
    messages: opts.messages,
    model: opts.model ?? "default",
    stream: false,
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 2048,
  };

  if (opts.topP != null) body.top_p = opts.topP;
  if (opts.minP != null) body.min_p = opts.minP;
  if (opts.repeatPenalty != null) body.repeat_penalty = opts.repeatPenalty;
  if (opts.seed != null) body.seed = opts.seed;

  // When nativeToolCalling is enabled, pass tools via the OpenAI API body
  // (same logic as streamChatCompletion).
  if (opts.nativeToolCalling && opts.tools?.length) {
    body.tools = toOpenAITools(opts.tools);
  }

  if (opts.grammar) {
    body.grammar = opts.grammar;
  }

  const endpoint = opts.baseUrl
    ? `${opts.baseUrl}/chat/completions`
    : `${LLM_BASE_URL}/v1/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.authHeader) headers["Authorization"] = opts.authHeader;

  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    const retryAfterRaw = response.headers.get("Retry-After");
    const retryAfterParsed = retryAfterRaw ? parseInt(retryAfterRaw, 10) : NaN;
    const retryAfter = Number.isFinite(retryAfterParsed) ? retryAfterParsed : null;
    const isRemote = !!opts.baseUrl;
    if (isRemote) {
      console.error(`[llm] Remote API error ${response.status}: ${text.slice(0, 500)}`);
    }
    throw new LLMError({
      message: isRemote
        ? `Remote API error (${response.status})`
        : `LLM server error ${response.status}: ${text.slice(0, 200)}`,
      status: response.status,
      retryAfter,
      isRemote,
    });
  }

  return response.json() as Promise<Record<string, unknown>>;
}

/**
 * List available models from ik_llama.cpp.
 */
export async function listModels(): Promise<Record<string, unknown>> {
  const response = await fetch(`${LLM_BASE_URL}/v1/models`);
  if (!response.ok) {
    throw new Error(`LLM server error ${response.status}`);
  }
  return response.json() as Promise<Record<string, unknown>>;
}
