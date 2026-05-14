import { describe, it, expect } from "bun:test";
import type {
  VisionClient, SummarizeClient, EmbedClient, ChatClient,
  ChatMessage, ChatResult, ChatToolCall, EmbedResult,
  VectorStoreClient, SearchIndexClient, WebFetchClient,
  VideoGenClient, MediaDownloadClient,
} from "../../../services/capabilities/contracts.js";
import type { CapabilityClient } from "../../../services/providers/types.js";

describe("capability contracts", () => {
  it("VisionClient.analyze accepts imagePath + prompt and returns string|null", () => {
    const stub: VisionClient = {
      async analyze({ imagePath: _i, prompt: _p }) { return "result"; },
    };
    expect(typeof stub.analyze).toBe("function");
  });

  it("SummarizeClient.summarize accepts messages + optional maxTokens", () => {
    const stub: SummarizeClient = {
      async summarize(_messages: ChatMessage[]) { return "summary"; },
    };
    expect(typeof stub.summarize).toBe("function");
  });

  it("EmbedClient.embed returns Float32Array vector + dim", () => {
    const stub: EmbedClient = {
      async embed(_text: string): Promise<EmbedResult> {
        return { vector: new Float32Array([0.1, 0.2]), dim: 2 };
      },
    };
    expect(typeof stub.embed).toBe("function");
  });

  it("ChatClient.chat returns ChatResult with content + finishReason", () => {
    const stub: ChatClient = {
      async chat(_messages: ChatMessage[]): Promise<ChatResult> {
        return { content: "hi", finishReason: "stop" };
      },
    };
    expect(typeof stub.chat).toBe("function");
  });

  it("ChatResult can carry structured tool calls", () => {
    const toolCall: ChatToolCall = {
      id: "call_1",
      type: "function",
      function: {
        name: "internet_search",
        arguments: JSON.stringify({ query: "widgets" }),
      },
    };
    const result: ChatResult = {
      content: "",
      finishReason: "tool_calls",
      toolCalls: [toolCall],
    };
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls?.[0]?.function.name).toBe("internet_search");
    expect(result.finishReason).toBe("tool_calls");
  });

  it("ChatResult.toolCalls is optional", () => {
    const result: ChatResult = { content: "prose", finishReason: "stop" };
    expect(result.toolCalls).toBeUndefined();
  });

  it("CapabilityClient<vision> resolves to VisionClient", () => {
    const v: CapabilityClient<"vision"> = {
      async analyze({ imagePath: _i, prompt: _p }) { return null; },
    };
    expect(typeof v.analyze).toBe("function");
  });

  it("CapabilityClient<summarize.fast> resolves to SummarizeClient", () => {
    const s: CapabilityClient<"summarize.fast"> = {
      async summarize(_msgs) { return ""; },
    };
    expect(typeof s.summarize).toBe("function");
  });

  it("VectorStoreClient.upsert accepts points + vector", () => {
    const stub: VectorStoreClient = {
      async ensureCollection() {},
      async upsert() {},
      async search() { return []; },
      async delete() {},
      async stats() { return null; },
    };
    expect(typeof stub.upsert).toBe("function");
  });

  it("SearchIndexClient.search returns SearchHits", () => {
    const stub: SearchIndexClient = {
      async ensureIndex() {},
      async upsertDocuments() {},
      async search() { return []; },
      async delete() {},
    };
    expect(typeof stub.search).toBe("function");
  });

  it("WebFetchClient.fetch returns WebFetchResult", () => {
    const stub: WebFetchClient = {
      async fetch(url) { return { url, markdown: "" }; },
      async crawl() { return []; },
    };
    expect(typeof stub.fetch).toBe("function");
  });

  it("VideoGenClient.submit returns jobId", () => {
    const stub: VideoGenClient = {
      async submit() { return { jobId: "abc" }; },
      async getJob() { return { id: "abc", status: "queued" }; },
    };
    expect(typeof stub.submit).toBe("function");
  });

  it("MediaDownloadClient.submit returns jobId", () => {
    const stub: MediaDownloadClient = {
      async submit() { return { jobId: "abc" }; },
      async getJob() { return { id: "abc", status: "pending" }; },
    };
    expect(typeof stub.submit).toBe("function");
  });
});
