import { describe, it, expect, beforeEach } from "bun:test";
import { StreamInterceptor, parseSSELines, SSELineBuffer } from "../../../services/chat/streamInterceptor.js";

describe("parseSSELines", () => {
  it("extracts data from SSE lines", () => {
    const text = 'data: {"choices":[]}\n\ndata: [DONE]\n';
    const results = parseSSELines(text);
    expect(results).toEqual(['{"choices":[]}', "[DONE]"]);
  });

  it("ignores non-data lines", () => {
    const text = "event: message\ndata: hello\nretry: 3000\n";
    expect(parseSSELines(text)).toEqual(["hello"]);
  });

  it("returns empty array for empty input", () => {
    expect(parseSSELines("")).toEqual([]);
  });

  it("handles multiple data lines without blanks", () => {
    const text = "data: a\ndata: b\ndata: c\n";
    expect(parseSSELines(text)).toEqual(["a", "b", "c"]);
  });
});

describe("StreamInterceptor", () => {
  let interceptor: StreamInterceptor;

  beforeEach(() => {
    interceptor = new StreamInterceptor();
  });

  it("returns isDone for [DONE] sentinel", () => {
    const result = interceptor.processChunk("[DONE]");
    expect(result.isDone).toBe(true);
    expect(result.contentDelta).toBeUndefined();
  });

  it("returns empty object for malformed JSON", () => {
    const result = interceptor.processChunk("not json");
    expect(result).toEqual({});
  });

  it("extracts content delta", () => {
    const chunk = JSON.stringify({
      choices: [{ delta: { content: "Hello" }, finish_reason: null }],
    });
    const result = interceptor.processChunk(chunk);
    expect(result.contentDelta).toBe("Hello");
    expect(result.isDone).toBeUndefined();
    expect(result.isToolCallComplete).toBeUndefined();
  });

  it("returns isDone on finish_reason stop", () => {
    const chunk = JSON.stringify({
      choices: [{ delta: {}, finish_reason: "stop" }],
    });
    const result = interceptor.processChunk(chunk);
    expect(result.isDone).toBe(true);
  });

  it("accumulates tool call deltas across chunks", () => {
    // First chunk: tool call start
    const chunk1 = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_abc",
                function: { name: "read_file", arguments: '{"pat' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    // Second chunk: arguments continuation
    const chunk2 = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                function: { arguments: 'h":"/tmp/f"}' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    // Third chunk: finish
    const chunk3 = JSON.stringify({
      choices: [{ delta: {}, finish_reason: "tool_calls" }],
    });

    const r1 = interceptor.processChunk(chunk1);
    expect(r1.toolCallDeltas).toHaveLength(1);
    expect(r1.toolCallDeltas![0].name).toBe("read_file");

    const r2 = interceptor.processChunk(chunk2);
    expect(r2.toolCallDeltas).toHaveLength(1);

    const r3 = interceptor.processChunk(chunk3);
    expect(r3.isToolCallComplete).toBe(true);

    // Flush and verify
    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].id).toBe("call_abc");
    expect(calls[0].name).toBe("read_file");
    expect(calls[0].arguments).toEqual({ path: "/tmp/f" });
  });

  it("handles multiple parallel tool calls", () => {
    const chunk1 = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_1",
                function: { name: "read_file", arguments: '{"path":"/a"}' },
              },
              {
                index: 1,
                id: "call_2",
                function: { name: "read_file", arguments: '{"path":"/b"}' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    const chunk2 = JSON.stringify({
      choices: [{ delta: {}, finish_reason: "tool_calls" }],
    });

    interceptor.processChunk(chunk1);
    interceptor.processChunk(chunk2);

    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0].name).toBe("read_file");
    expect(calls[0].arguments).toEqual({ path: "/a" });
    expect(calls[1].name).toBe("read_file");
    expect(calls[1].arguments).toEqual({ path: "/b" });
  });

  it("flushToolCalls resets state", () => {
    const chunk = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_x",
                function: { name: "exec_command", arguments: '{"cmd":"ls"}' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    interceptor.processChunk(chunk);
    const first = interceptor.flushToolCalls();
    expect(first).toHaveLength(1);

    // Second flush should be empty
    const second = interceptor.flushToolCalls();
    expect(second).toHaveLength(0);
  });

  it("handles malformed tool call arguments gracefully", () => {
    const chunk = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_bad",
                function: { name: "test", arguments: "not valid json{" },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    interceptor.processChunk(chunk);
    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].arguments).toEqual({ _raw: "not valid json{" });
  });

  it("repairs truncated tool call JSON arguments", () => {
    // Simulate model sending truncated arguments: {"command":"ls -la ~
    const chunk = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_trunc",
                function: { name: "exec_command", arguments: '{"command":"ls -la ~' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    interceptor.processChunk(chunk);
    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].arguments).toEqual({ command: "ls -la ~" });
  });

  it("repairs JSON missing only closing brace", () => {
    const chunk = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_trunc2",
                function: { name: "read_file", arguments: '{"path":"/home/user/file.txt"' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    interceptor.processChunk(chunk);
    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].arguments).toEqual({ path: "/home/user/file.txt" });
  });

  it("falls through to _raw when JSON is unrepairable", () => {
    const chunk = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_bad2",
                function: { name: "test", arguments: "{" },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    interceptor.processChunk(chunk);
    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].arguments).toEqual({ _raw: "{" });
  });

  it("handles function_call finish_reason", () => {
    const chunk = JSON.stringify({
      choices: [{ delta: {}, finish_reason: "function_call" }],
    });
    const result = interceptor.processChunk(chunk);
    expect(result.isToolCallComplete).toBe(true);
  });

  it("reset clears pending tool calls", () => {
    const chunk = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_r",
                function: { name: "test", arguments: "{}" },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    interceptor.processChunk(chunk);
    interceptor.reset();

    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(0);
  });

  it("handles chunk with no choices", () => {
    const chunk = JSON.stringify({ choices: [] });
    const result = interceptor.processChunk(chunk);
    expect(result).toEqual({});
  });

  it("handles content with tool_calls in same delta", () => {
    const chunk = JSON.stringify({
      choices: [
        {
          delta: {
            content: "Thinking...",
            tool_calls: [
              {
                index: 0,
                id: "call_mix",
                function: { name: "read_file", arguments: '{"path":"/x"}' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });

    const result = interceptor.processChunk(chunk);
    expect(result.contentDelta).toBe("Thinking...");
    expect(result.toolCallDeltas).toHaveLength(1);
  });

  // Thinking block tests
  it("separates thinking blocks from content", () => {
    const chunk = JSON.stringify({
      choices: [
        {
          delta: { content: "<think>reasoning here</think>visible text" },
          finish_reason: null,
        },
      ],
    });

    const result = interceptor.processChunk(chunk);
    expect(result.thinkingDelta).toBe("reasoning here");
    expect(result.contentDelta).toBe("visible text");
  });

  it("handles thinking block split across chunks", () => {
    const chunk1 = JSON.stringify({
      choices: [
        { delta: { content: "before<think>thinking" }, finish_reason: null },
      ],
    });
    const chunk2 = JSON.stringify({
      choices: [
        { delta: { content: " more</think>after" }, finish_reason: null },
      ],
    });

    const r1 = interceptor.processChunk(chunk1);
    expect(r1.contentDelta).toBe("before");
    expect(r1.thinkingDelta).toBe("thinking");

    const r2 = interceptor.processChunk(chunk2);
    expect(r2.thinkingDelta).toBe(" more");
    expect(r2.contentDelta).toBe("after");
  });

  it("handles content with no thinking blocks", () => {
    const chunk = JSON.stringify({
      choices: [
        { delta: { content: "plain text" }, finish_reason: null },
      ],
    });

    const result = interceptor.processChunk(chunk);
    expect(result.contentDelta).toBe("plain text");
    expect(result.thinkingDelta).toBeUndefined();
  });

  it("handles thinking-only content", () => {
    const chunk = JSON.stringify({
      choices: [
        {
          delta: { content: "<think>all thinking</think>" },
          finish_reason: null,
        },
      ],
    });

    const result = interceptor.processChunk(chunk);
    expect(result.thinkingDelta).toBe("all thinking");
    expect(result.contentDelta).toBeUndefined();
  });
});

describe("SSELineBuffer", () => {
  it("handles complete lines in a single chunk", () => {
    const buf = new SSELineBuffer();
    const items = buf.feed('data: {"a":1}\ndata: {"b":2}\n');
    expect(items).toEqual(['{"a":1}', '{"b":2}']);
  });

  it("buffers partial lines across chunks", () => {
    const buf = new SSELineBuffer();
    // Split a data line across two TCP chunks
    const items1 = buf.feed('data: {"command":"ls -la');
    expect(items1).toEqual([]); // no complete line yet

    const items2 = buf.feed(' ~"}\n');
    expect(items2).toEqual(['{"command":"ls -la ~"}']);
  });

  it("handles multiple splits across chunks", () => {
    const buf = new SSELineBuffer();
    expect(buf.feed("da")).toEqual([]);
    expect(buf.feed("ta: hel")).toEqual([]);
    expect(buf.feed("lo\n")).toEqual(["hello"]);
  });

  it("flush returns remaining partial line", () => {
    const buf = new SSELineBuffer();
    buf.feed("data: final");
    const flushed = buf.flush();
    expect(flushed).toEqual(["final"]);
  });

  it("flush returns empty for non-data partial", () => {
    const buf = new SSELineBuffer();
    buf.feed("event: message");
    expect(buf.flush()).toEqual([]);
  });

  it("flush returns empty when no partial", () => {
    const buf = new SSELineBuffer();
    buf.feed("data: complete\n");
    expect(buf.flush()).toEqual([]);
  });

  it("ignores non-data lines", () => {
    const buf = new SSELineBuffer();
    const items = buf.feed("event: message\ndata: hello\nretry: 3000\n");
    expect(items).toEqual(["hello"]);
  });

  it("handles tool call arguments split across chunks", () => {
    const buf = new SSELineBuffer();
    const interceptor = new StreamInterceptor();

    // Simulate a tool call SSE line split across two TCP chunks
    const fullLine = JSON.stringify({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            id: "call_1",
            function: { name: "exec_command", arguments: '{"command":"ls -la ~"}' },
          }],
        },
        finish_reason: null,
      }],
    });

    // Split in the middle of the JSON
    const splitPoint = Math.floor(fullLine.length / 2);
    const chunk1 = "data: " + fullLine.slice(0, splitPoint);
    const chunk2 = fullLine.slice(splitPoint) + "\n";

    const items1 = buf.feed(chunk1);
    expect(items1).toEqual([]); // still buffering

    const items2 = buf.feed(chunk2);
    expect(items2).toHaveLength(1);

    // Now process through the interceptor — should parse cleanly
    const result = interceptor.processChunk(items2[0]);
    expect(result.toolCallDeltas).toHaveLength(1);
    expect(result.toolCallDeltas![0].name).toBe("exec_command");

    // Simulate finish_reason
    const finishItems = buf.feed(
      "data: " + JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }) + "\n"
    );
    interceptor.processChunk(finishItems[0]);

    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].arguments).toEqual({ command: "ls -la ~" });
  });
});

describe("XML tool_call parsing", () => {
  let interceptor: StreamInterceptor;

  beforeEach(() => {
    interceptor = new StreamInterceptor();
  });

  it("parses a complete tool_call XML from content", () => {
    const chunk = JSON.stringify({
      choices: [{
        delta: {
          content: '<tool_call>\n<function=exec_command>\n<parameter=command>\nls -la ~\n</parameter>\n</function>\n</tool_call>',
        },
        finish_reason: null,
      }],
    });

    const result = interceptor.processChunk(chunk);
    expect(result.toolCallDeltas).toHaveLength(1);
    expect(result.toolCallDeltas![0].name).toBe("exec_command");
    expect(result.contentDelta).toBeUndefined(); // tool call XML not forwarded as content

    // Simulate stream end
    const stopResult = interceptor.processChunk(
      JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })
    );
    expect(stopResult.isToolCallComplete).toBe(true);
    expect(stopResult.isDone).toBeUndefined();

    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("exec_command");
    expect(calls[0].arguments).toEqual({ command: "ls -la ~" });
  });

  it("parses tool_call XML split across multiple content chunks", () => {
    const chunks = [
      '<tool_call>\n<function=exec_',
      'command>\n<parameter=comma',
      'nd>\nls -la ~\n</parameter>\n</function>\n</tool_call>',
    ];

    for (const content of chunks) {
      interceptor.processChunk(
        JSON.stringify({
          choices: [{ delta: { content }, finish_reason: null }],
        })
      );
    }

    const stopResult = interceptor.processChunk(
      JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })
    );
    expect(stopResult.isToolCallComplete).toBe(true);

    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("exec_command");
    expect(calls[0].arguments).toEqual({ command: "ls -la ~" });
  });

  it("separates content before tool_call from the tool call itself", () => {
    const chunk = JSON.stringify({
      choices: [{
        delta: {
          content: 'Let me check that for you.\n\n<tool_call>\n<function=exec_command>\n<parameter=command>\nls ~\n</parameter>\n</function>\n</tool_call>',
        },
        finish_reason: null,
      }],
    });

    const result = interceptor.processChunk(chunk);
    expect(result.contentDelta).toBe("Let me check that for you.\n\n");
    expect(result.toolCallDeltas).toHaveLength(1);
  });

  it("handles multiple tool calls in content", () => {
    const chunk = JSON.stringify({
      choices: [{
        delta: {
          content: '<tool_call>\n<function=read_file>\n<parameter=path>\n/etc/hosts\n</parameter>\n</function>\n</tool_call>\n<tool_call>\n<function=exec_command>\n<parameter=command>\nwhoami\n</parameter>\n</function>\n</tool_call>',
        },
        finish_reason: null,
      }],
    });

    interceptor.processChunk(chunk);

    const stopResult = interceptor.processChunk(
      JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })
    );
    expect(stopResult.isToolCallComplete).toBe(true);

    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0].name).toBe("read_file");
    expect(calls[0].arguments).toEqual({ path: "/etc/hosts" });
    expect(calls[1].name).toBe("exec_command");
    expect(calls[1].arguments).toEqual({ command: "whoami" });
  });

  it("handles tool_call with thinking block before it", () => {
    // Simulate <think>reasoning</think> then tool call
    const chunk1 = JSON.stringify({
      choices: [{
        delta: { content: "<think>The user wants to see files</think>" },
        finish_reason: null,
      }],
    });
    const chunk2 = JSON.stringify({
      choices: [{
        delta: {
          content: '<tool_call>\n<function=exec_command>\n<parameter=command>\nls\n</parameter>\n</function>\n</tool_call>',
        },
        finish_reason: null,
      }],
    });

    const r1 = interceptor.processChunk(chunk1);
    expect(r1.thinkingDelta).toBe("The user wants to see files");

    const r2 = interceptor.processChunk(chunk2);
    expect(r2.toolCallDeltas).toHaveLength(1);

    const calls = interceptor.flushToolCalls();
    expect(calls[0].arguments).toEqual({ command: "ls" });
  });

  it("treats finish_reason=stop as isDone when no tool calls", () => {
    const chunk = JSON.stringify({
      choices: [{ delta: { content: "Hello!" }, finish_reason: null }],
    });
    interceptor.processChunk(chunk);

    const stopResult = interceptor.processChunk(
      JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })
    );
    expect(stopResult.isDone).toBe(true);
    expect(stopResult.isToolCallComplete).toBeUndefined();
  });

  it("[DONE] signals isToolCallComplete when tool calls are pending", () => {
    const chunk = JSON.stringify({
      choices: [{
        delta: {
          content: '<tool_call>\n<function=exec_command>\n<parameter=command>\npwd\n</parameter>\n</function>\n</tool_call>',
        },
        finish_reason: null,
      }],
    });

    interceptor.processChunk(chunk);
    const doneResult = interceptor.processChunk("[DONE]");
    expect(doneResult.isToolCallComplete).toBe(true);
    expect(doneResult.isDone).toBeUndefined();
  });

  it("handles multiline parameter values", () => {
    const chunk = JSON.stringify({
      choices: [{
        delta: {
          content: '<tool_call>\n<function=write_file>\n<parameter=path>\n/tmp/test.txt\n</parameter>\n<parameter=content>\nline 1\nline 2\nline 3\n</parameter>\n</function>\n</tool_call>',
        },
        finish_reason: null,
      }],
    });

    interceptor.processChunk(chunk);
    const calls = interceptor.flushToolCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].arguments).toEqual({
      path: "/tmp/test.txt",
      content: "line 1\nline 2\nline 3",
    });
  });

  it("handles Kimi-K2.5 'reasoning' field (not reasoning_content)", () => {
    const chunk = JSON.stringify({
      choices: [{
        delta: { reasoning: "Let me think about this" },
        finish_reason: null,
      }],
    });
    const result = interceptor.processChunk(chunk);
    expect(result.thinkingDelta).toBe("Let me think about this");
    expect(result.contentDelta).toBeUndefined();
  });

  it("handles DeepSeek 'reasoning_content' field", () => {
    const chunk = JSON.stringify({
      choices: [{
        delta: { reasoning_content: "Step 1: analyze" },
        finish_reason: null,
      }],
    });
    const result = interceptor.processChunk(chunk);
    expect(result.thinkingDelta).toBe("Step 1: analyze");
    expect(result.contentDelta).toBeUndefined();
  });

  it("prefers reasoning_content over reasoning when both present", () => {
    const chunk = JSON.stringify({
      choices: [{
        delta: { reasoning_content: "from rc", reasoning: "from r" },
        finish_reason: null,
      }],
    });
    const result = interceptor.processChunk(chunk);
    expect(result.thinkingDelta).toBe("from rc");
  });
});
