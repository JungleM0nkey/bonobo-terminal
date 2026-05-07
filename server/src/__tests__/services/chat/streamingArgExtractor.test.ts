import { describe, it, expect } from "bun:test";
import { extractStreamingArgValue } from "../../../services/chat/parsing/streamingArgExtractor.js";

describe("extractStreamingArgValue (native mode)", () => {
  it.each([
    {
      desc: "extracts partial content arg from open string",
      raw: '{"path":"/foo.sh","content":"#!/bin/bash\\nls',
      toolName: "write_file",
      expected: { argName: "content", partial: "#!/bin/bash\nls", toolName: "write_file" },
    },
    {
      desc: "extracts partial script arg",
      raw: '{"script":"set -euo pipefail\\necho hi',
      toolName: "exec_script",
      expected: { argName: "script", partial: "set -euo pipefail\necho hi", toolName: "exec_script" },
    },
    {
      desc: "extracts partial code arg for exec_tool_chain",
      raw: '{"code":"const x = await read_file({path: \\"/foo\\"});\\nreturn x',
      toolName: "exec_tool_chain",
      expected: {
        argName: "code",
        partial: 'const x = await read_file({path: "/foo"});\nreturn x',
        toolName: "exec_tool_chain",
      },
    },
    {
      desc: "handles escaped quotes inside the partial value",
      raw: '{"content":"hello \\"world',
      toolName: "write_file",
      expected: { argName: "content", partial: 'hello "world', toolName: "write_file" },
    },
    {
      desc: "handles empty starting value",
      raw: '{"content":"',
      toolName: "write_file",
      expected: { argName: "content", partial: "", toolName: "write_file" },
    },
    {
      desc: "does not match nested authored keys inside another string value",
      // The literal text `"content":"...` appears inside the value of a different
      // top-level key. The regex must anchor to the top-level key boundary and
      // return the OUTER content value, not the nested fake match.
      raw: '{"path":"/x.md","content":"see \\"content\\":\\"foo\\" for de',
      toolName: "write_file",
      expected: {
        argName: "content",
        partial: 'see "content":"foo" for de',
        toolName: "write_file",
      },
    },
  ])("$desc", ({ raw, toolName, expected }) => {
    const result = extractStreamingArgValue(raw, "native", toolName);
    expect(result).toEqual(expected);
  });

  it("returns null when no authored arg key has appeared yet", () => {
    expect(extractStreamingArgValue('{"path":"/foo.sh"', "native")).toBeNull();
    expect(extractStreamingArgValue("", "native")).toBeNull();
    expect(extractStreamingArgValue("{", "native")).toBeNull();
  });

  it("returns null once the value string is closed", () => {
    // Closed string: no live preview needed (tool_calls SSE event will carry the final value).
    expect(extractStreamingArgValue('{"content":"done"', "native")).toBeNull();
    expect(extractStreamingArgValue('{"content":"done"}', "native")).toBeNull();
  });

  it("returns null for unrelated keys only", () => {
    expect(extractStreamingArgValue('{"path":"/x","name":"y"', "native")).toBeNull();
  });

  it("handles a value containing an escape that ends mid-pair", () => {
    // If the chunk boundary lands between `\` and the escaped char, fall back to null
    // until the next chunk completes the escape pair. Avoids emitting a half-escape.
    const raw = '{"content":"hello \\';
    const result = extractStreamingArgValue(raw, "native", "write_file");
    expect(result).toBeNull();
  });

  it("returns null when the only occurrence of an authored key is inside a string value", () => {
    // exec_command-style call where `content` only appears inside the command string.
    const raw = '{"command":"echo \\"content\\":\\"hello';
    const result = extractStreamingArgValue(raw, "native", "write_file");
    expect(result).toBeNull();
  });
});

describe("extractStreamingArgValue (xml mode)", () => {
  it.each([
    {
      desc: "extracts partial content for write_file mid-stream",
      buf: "\n<function=write_file>\n<parameter=path>\n/foo.py\n</parameter>\n<parameter=content>\ndef hello():\n    pass",
      expected: {
        argName: "content",
        partial: "def hello():\n    pass",
        toolName: "write_file",
      },
    },
    {
      desc: "extracts complete content when </parameter> has closed",
      buf: "\n<function=write_file>\n<parameter=path>\n/foo.py\n</parameter>\n<parameter=content>\ndef hello():\n    pass\n</parameter>\n",
      expected: {
        argName: "content",
        partial: "def hello():\n    pass",
        toolName: "write_file",
      },
    },
    {
      desc: "extracts partial script for exec_script",
      buf: "\n<function=exec_script>\n<parameter=script>\n#!/bin/bash\necho hi",
      expected: {
        argName: "script",
        partial: "#!/bin/bash\necho hi",
        toolName: "exec_script",
      },
    },
    {
      desc: "extracts partial code for exec_tool_chain",
      buf: "\n<function=exec_tool_chain>\n<parameter=description>\nfetch and print\n</parameter>\n<parameter=code>\nconst x = await read_file",
      expected: {
        argName: "code",
        partial: "const x = await read_file",
        toolName: "exec_tool_chain",
      },
    },
  ])("$desc", ({ buf, expected }) => {
    const result = extractStreamingArgValue(buf, "xml");
    expect(result).toEqual(expected);
  });

  it.each([
    {
      desc: "returns null when no streaming-target function has appeared",
      bufs: ["\n<function=exec_command>", ""],
    },
    {
      desc: "returns null when function tag is for a non-streaming tool",
      bufs: ["\n<function=read_file>\n<parameter=path>\n/foo\n</parameter>\n"],
    },
    {
      desc: "returns null until the parameter tag has fully opened",
      bufs: ["\n<function=write_file>\n<parameter=path>\n/x\n</parameter>\n<parameter=conte"],
    },
    {
      desc: "returns null for empty value before any chars stream",
      // After the leading newline strip, empty string. Treat as "no preview yet".
      bufs: ["\n<function=write_file>\n<parameter=content>\n"],
    },
  ])("$desc", ({ bufs }) => {
    for (const buf of bufs) {
      expect(extractStreamingArgValue(buf, "xml")).toBeNull();
    }
  });
});
