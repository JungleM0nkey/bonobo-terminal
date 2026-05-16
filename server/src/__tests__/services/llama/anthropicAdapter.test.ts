import { describe, it, expect, afterEach } from "bun:test";

import {
  isAnthropicBaseUrl,
  buildAnthropicRequest,
  translateAnthropicStream,
  streamAnthropicChatCompletion,
} from "../../../services/llama/client/anthropicAdapter.js";
import type { ChatMessage } from "../../../types/index.js";

// ─────────────────────────────────────────────────────────────────────
// isAnthropicBaseUrl
// ─────────────────────────────────────────────────────────────────────

describe("isAnthropicBaseUrl", () => {
  it("matches api.anthropic.com and subdomains", () => {
    expect(isAnthropicBaseUrl("https://api.anthropic.com/v1")).toBe(true);
    expect(isAnthropicBaseUrl("https://api.anthropic.com/v1/messages")).toBe(true);
    expect(isAnthropicBaseUrl("https://foo.anthropic.com/")).toBe(true);
  });

  it("does NOT match other providers", () => {
    expect(isAnthropicBaseUrl("https://api.synthetic.new/openai/v1")).toBe(false);
    expect(isAnthropicBaseUrl("https://api.deepinfra.com/v1/openai")).toBe(false);
    expect(isAnthropicBaseUrl("http://localhost:8080")).toBe(false);
    expect(isAnthropicBaseUrl(undefined)).toBe(false);
    expect(isAnthropicBaseUrl("")).toBe(false);
    expect(isAnthropicBaseUrl("not-a-url")).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────
// buildAnthropicRequest — message + tool + caching shape
// ─────────────────────────────────────────────────────────────────────

describe("buildAnthropicRequest", () => {
  it("extracts system message to top-level system field (string form when no caching)", () => {
    process.env.ANTHROPIC_DISABLE_CACHING = "1";
    try {
      const body = buildAnthropicRequest({
        messages: [
          { role: "system", content: "You are helpful." },
          { role: "user", content: "Hi" },
        ],
        model: "claude-opus-4-7",
        authHeader: "Bearer sk-ant-xxx",
      });
      expect(body.system).toBe("You are helpful.");
      expect(body.messages).toHaveLength(1);
      expect(body.messages[0].role).toBe("user");
    } finally {
      delete process.env.ANTHROPIC_DISABLE_CACHING;
    }
  });

  it("injects cache_control on system block when caching is enabled", () => {
    const body = buildAnthropicRequest({
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: "Hi" },
      ],
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant-xxx",
    });
    expect(Array.isArray(body.system)).toBe(true);
    const blocks = body.system as Array<{ type: string; text: string; cache_control?: object }>;
    expect(blocks[0].text).toBe("You are helpful.");
    expect(blocks[0].cache_control).toEqual({ type: "ephemeral" });
  });

  it("collapses consecutive tool results into a single user message with tool_result blocks", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "do two things" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "toolu_1", type: "function", function: { name: "read_file", arguments: '{"path":"a"}' } },
          { id: "toolu_2", type: "function", function: { name: "read_file", arguments: '{"path":"b"}' } },
        ],
      },
      { role: "tool", tool_call_id: "toolu_1", content: "contents of a" },
      { role: "tool", tool_call_id: "toolu_2", content: "contents of b" },
    ];
    const body = buildAnthropicRequest({
      messages,
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant",
    });
    // user → assistant → user(tool_results×2)
    expect(body.messages).toHaveLength(3);
    const last = body.messages[2];
    expect(last.role).toBe("user");
    expect(Array.isArray(last.content)).toBe(true);
    const blocks = last.content as Array<{ type: string; tool_use_id: string; content: string }>;
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_1" });
    expect(blocks[1]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_2" });
  });

  it("converts assistant tool_calls into tool_use content blocks with parsed input", () => {
    const messages: ChatMessage[] = [
      {
        role: "assistant",
        content: "I'll read this file.",
        tool_calls: [
          {
            id: "toolu_xx",
            type: "function",
            function: { name: "read_file", arguments: '{"path":"foo.ts"}' },
          },
        ],
      },
      { role: "tool", tool_call_id: "toolu_xx", content: "file body" },
    ];
    const body = buildAnthropicRequest({
      messages,
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant",
    });
    const asst = body.messages[0];
    expect(asst.role).toBe("assistant");
    expect(Array.isArray(asst.content)).toBe(true);
    const blocks = asst.content as Array<{ type: string; text?: string; id?: string; input?: { path?: string } }>;
    expect(blocks[0]).toMatchObject({ type: "text", text: "I'll read this file." });
    expect(blocks[1]).toMatchObject({ type: "tool_use", id: "toolu_xx" });
    expect((blocks[1] as { input?: { path?: string } }).input).toEqual({ path: "foo.ts" });
  });

  it("strips data: prefix from image_url and emits anthropic image source", () => {
    const messages: ChatMessage[] = [
      {
        role: "user",
        content: [
          { type: "text", text: "look at this" },
          {
            type: "image_url",
            image_url: {
              url: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
            },
          },
        ],
      },
    ];
    const body = buildAnthropicRequest({
      messages,
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant",
    });
    const blocks = body.messages[0].content as Array<{
      type: string;
      text?: string;
      source?: { type: string; media_type: string; data: string };
    }>;
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: "text", text: "look at this" });
    expect(blocks[1]).toMatchObject({
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: "/9j/4AAQSkZJRg==" },
    });
  });

  it("formats tools as Anthropic shape (no type:function wrapper) and caches the last tool", () => {
    const body = buildAnthropicRequest({
      messages: [{ role: "user", content: "hi" }],
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant",
      tools: [
        {
          name: "read_file",
          description: "Reads a file.",
          parameters: { type: "object", properties: { path: { type: "string" } } },
          riskTier: "read" as const,
        },
        {
          name: "write_file",
          description: "Writes a file.",
          parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } } },
          riskTier: "read" as const,
        },
      ],
    });
    expect(body.tools).toBeDefined();
    expect(body.tools!).toHaveLength(2);
    expect(body.tools![0]).toMatchObject({
      name: "read_file",
      description: "Reads a file.",
      input_schema: { type: "object" },
    });
    // The last tool gets the cache breakpoint marker.
    expect(body.tools![0].cache_control).toBeUndefined();
    expect(body.tools![1].cache_control).toEqual({ type: "ephemeral" });
  });

  it("does NOT include type:'function' anywhere in the tools array", () => {
    const body = buildAnthropicRequest({
      messages: [{ role: "user", content: "hi" }],
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant",
      tools: [{ name: "tool_a", description: "", parameters: {}, riskTier: "read" as const }],
    });
    const serialized = JSON.stringify(body.tools);
    expect(serialized).not.toContain('"type":"function"');
  });

  it("requires max_tokens — defaults to 4096 when omitted", () => {
    const body = buildAnthropicRequest({
      messages: [{ role: "user", content: "hi" }],
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant",
    });
    expect(body.max_tokens).toBe(4096);
  });

  it("enables extended thinking when budget is set and disableThinking is false", () => {
    const body = buildAnthropicRequest({
      messages: [{ role: "user", content: "hi" }],
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant",
      maxTokens: 16000,
      thinkingBudget: 8000,
      temperature: 0.5,
      topP: 0.9,
    });
    expect(body.thinking).toEqual({ type: "enabled", budget_tokens: 8000 });
    // Thinking forces temperature: 1 and drops top_p/top_k.
    expect(body.temperature).toBe(1);
    expect(body.top_p).toBeUndefined();
  });

  it("clamps thinking budget to max_tokens - 1", () => {
    const body = buildAnthropicRequest({
      messages: [{ role: "user", content: "hi" }],
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant",
      maxTokens: 4096,
      thinkingBudget: 50000,
    });
    expect(body.thinking?.budget_tokens).toBe(4095);
  });

  it("ignores thinking when disableThinking is true (follow-up rounds)", () => {
    const body = buildAnthropicRequest({
      messages: [{ role: "user", content: "hi" }],
      model: "claude-opus-4-7",
      authHeader: "Bearer sk-ant",
      thinkingBudget: 8000,
      disableThinking: true,
    });
    expect(body.thinking).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────
// translateAnthropicStream — SSE event remapping
// ─────────────────────────────────────────────────────────────────────

/** Build a ReadableStream<Uint8Array> from a string of SSE bytes. */
function streamFromString(s: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(s));
      controller.close();
    },
  });
}

/** Consume a stream into a single string. */
async function collectStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

/** Parse the OpenAI-style `data: {...}` events from the translated stream. */
function parseOpenAiSse(s: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const line of s.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const payload = line.slice(6).trim();
    if (payload === "[DONE]") continue;
    try {
      out.push(JSON.parse(payload));
    } catch {
      /* skip */
    }
  }
  return out;
}

describe("translateAnthropicStream", () => {
  it("translates a text-only response into OpenAI delta.content chunks + [DONE]", async () => {
    const sse = [
      `event: message_start\ndata: {"type":"message_start","message":{"id":"m1","usage":{"input_tokens":10,"output_tokens":0}}}\n\n`,
      `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" world"}}\n\n`,
      `event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n`,
      `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}\n\n`,
      `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
    ].join("");
    const out = await collectStream(translateAnthropicStream(streamFromString(sse), "claude-opus-4-7"));
    expect(out).toContain("data: [DONE]");

    const events = parseOpenAiSse(out);
    const allContent = events
      .map((e) => {
        const choices = e.choices as Array<{ delta?: { content?: string } }> | undefined;
        return choices?.[0]?.delta?.content ?? "";
      })
      .join("");
    expect(allContent).toBe("Hello world");

    // Final event carries finish_reason: "stop" + usage.
    const finalEvt = events[events.length - 1];
    const finalChoice = (finalEvt.choices as Array<{ finish_reason: string }>)?.[0];
    expect(finalChoice.finish_reason).toBe("stop");
    expect(finalEvt.usage).toBeDefined();
    const usage = finalEvt.usage as { prompt_tokens: number; completion_tokens: number };
    expect(usage.prompt_tokens).toBe(10);
    expect(usage.completion_tokens).toBe(7);
  });

  it("translates a tool_use block into OpenAI tool_calls deltas", async () => {
    const sse = [
      `event: message_start\ndata: {"type":"message_start","message":{"id":"m1","usage":{"input_tokens":5,"output_tokens":0}}}\n\n`,
      `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_abc","name":"read_file","input":{}}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":"}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\\"foo.ts\\"}"}}\n\n`,
      `event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n`,
      `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":12}}\n\n`,
      `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
    ].join("");
    const out = await collectStream(translateAnthropicStream(streamFromString(sse), "claude-opus-4-7"));
    const events = parseOpenAiSse(out);

    // Find the tool_call open event (carries id + name).
    const openEvt = events.find((e) => {
      const tcs = (e.choices as Array<{ delta?: { tool_calls?: Array<{ id?: string }> } }>)?.[0]?.delta?.tool_calls;
      return tcs?.[0]?.id === "toolu_abc";
    });
    expect(openEvt).toBeDefined();
    const openTc = ((openEvt!.choices as Array<{ delta: { tool_calls: Array<unknown> } }>)[0].delta.tool_calls)[0] as {
      id: string;
      type: string;
      function: { name: string; arguments: string };
      index: number;
    };
    expect(openTc).toMatchObject({
      id: "toolu_abc",
      type: "function",
      function: { name: "read_file", arguments: "" },
      index: 0,
    });

    // Concatenate all argument deltas — they should reconstruct the JSON.
    const argsAccumulated = events
      .map((e) => {
        const tcs = (e.choices as Array<{ delta?: { tool_calls?: Array<{ function?: { arguments?: string } }> } }>)?.[0]?.delta?.tool_calls;
        return tcs?.[0]?.function?.arguments ?? "";
      })
      .join("");
    expect(argsAccumulated).toContain('"path":');
    expect(argsAccumulated).toContain('"foo.ts"');

    // Final finish_reason should be "tool_calls" (translated from stop_reason:"tool_use").
    const finalEvt = events[events.length - 1];
    const finalChoice = (finalEvt.choices as Array<{ finish_reason: string }>)?.[0];
    expect(finalChoice.finish_reason).toBe("tool_calls");
  });

  it("translates thinking_delta blocks into delta.reasoning_content", async () => {
    const sse = [
      `event: message_start\ndata: {"type":"message_start","message":{"id":"m1","usage":{"input_tokens":3,"output_tokens":0}}}\n\n`,
      `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Let me think..."}}\n\n`,
      `event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n`,
      `event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Answer."}}\n\n`,
      `event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n`,
      `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":15}}\n\n`,
      `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
    ].join("");
    const out = await collectStream(translateAnthropicStream(streamFromString(sse), "claude-opus-4-7"));
    const events = parseOpenAiSse(out);

    const reasoning = events
      .map((e) => (e.choices as Array<{ delta?: { reasoning_content?: string } }>)?.[0]?.delta?.reasoning_content ?? "")
      .join("");
    expect(reasoning).toBe("Let me think...");

    const content = events
      .map((e) => (e.choices as Array<{ delta?: { content?: string } }>)?.[0]?.delta?.content ?? "")
      .join("");
    expect(content).toBe("Answer.");
  });

  it("handles two parallel tool_use blocks with separate OpenAI indexes", async () => {
    const sse = [
      `event: message_start\ndata: {"type":"message_start","message":{"id":"m1","usage":{"input_tokens":5,"output_tokens":0}}}\n\n`,
      `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_a","name":"read_file","input":{}}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"p\\":1}"}}\n\n`,
      `event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n`,
      `event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_b","name":"read_file","input":{}}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"p\\":2}"}}\n\n`,
      `event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n`,
      `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":20}}\n\n`,
      `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
    ].join("");
    const out = await collectStream(translateAnthropicStream(streamFromString(sse), "claude-opus-4-7"));
    const events = parseOpenAiSse(out);

    // Gather every emitted tool_call delta by index.
    const argsByIdx = new Map<number, string>();
    const idsByIdx = new Map<number, string>();
    for (const e of events) {
      const tcs = (e.choices as Array<{ delta?: { tool_calls?: Array<{ index: number; id?: string; function?: { arguments?: string } }> } }>)?.[0]
        ?.delta?.tool_calls;
      if (!tcs) continue;
      for (const tc of tcs) {
        const idx = tc.index;
        if (tc.id) idsByIdx.set(idx, tc.id);
        if (tc.function?.arguments != null) {
          argsByIdx.set(idx, (argsByIdx.get(idx) ?? "") + tc.function.arguments);
        }
      }
    }
    expect(idsByIdx.get(0)).toBe("toolu_a");
    expect(idsByIdx.get(1)).toBe("toolu_b");
    expect(argsByIdx.get(0)).toBe('{"p":1}');
    expect(argsByIdx.get(1)).toBe('{"p":2}');
  });
});

// ─────────────────────────────────────────────────────────────────────
// streamAnthropicChatCompletion — pre-stream error mapping
// ─────────────────────────────────────────────────────────────────────

describe("streamAnthropicChatCompletion — error mapping", () => {
  const origFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it("maps 401 to LLMError{status:401, isRemote:true}", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: "Invalid API key" } }), {
        status: 401,
      })) as unknown as typeof fetch;
    let caught: unknown = null;
    try {
      await streamAnthropicChatCompletion({
        messages: [{ role: "user", content: "hi" }],
        model: "claude-opus-4-7",
        authHeader: "Bearer sk-ant-bad",
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    const err = caught as { status: number; isRemote: boolean; message: string };
    expect(err.status).toBe(401);
    expect(err.isRemote).toBe(true);
    expect(err.message).toContain("Invalid API key");
  });

  it("maps 429 with retry-after to LLMError{isRateLimit:true, retryAfter}", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: "rate limited" } }), {
        status: 429,
        headers: { "retry-after": "12" },
      })) as unknown as typeof fetch;
    let caught: unknown = null;
    try {
      await streamAnthropicChatCompletion({
        messages: [{ role: "user", content: "hi" }],
        model: "claude-opus-4-7",
        authHeader: "Bearer sk-ant",
      });
    } catch (e) {
      caught = e;
    }
    const err = caught as { status: number; isRateLimit: boolean; retryAfter: number | null };
    expect(err.status).toBe(429);
    expect(err.isRateLimit).toBe(true);
    expect(err.retryAfter).toBe(12);
  });

  it("maps 529 overload to LLMError{status:529, isRemote:true} (handled by 5xx fallback path)", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: "overloaded" } }), {
        status: 529,
      })) as unknown as typeof fetch;
    let caught: unknown = null;
    try {
      await streamAnthropicChatCompletion({
        messages: [{ role: "user", content: "hi" }],
        model: "claude-opus-4-7",
        authHeader: "Bearer sk-ant",
      });
    } catch (e) {
      caught = e;
    }
    const err = caught as { status: number; isRemote: boolean };
    expect(err.status).toBe(529);
    expect(err.isRemote).toBe(true);
  });
});
