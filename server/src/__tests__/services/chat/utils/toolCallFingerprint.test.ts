import { describe, test, expect } from "bun:test";
import { fingerprintToolCall } from "../../../../services/chat/utils/toolCallFingerprint.js";

describe("fingerprintToolCall", () => {
  test("identical (name, args) produce identical fingerprints", () => {
    const a = fingerprintToolCall("read_file", { path: "src/foo.ts" });
    const b = fingerprintToolCall("read_file", { path: "src/foo.ts" });
    expect(a).toBe(b);
  });

  test("different tool names diverge", () => {
    const a = fingerprintToolCall("read_file", { path: "x.ts" });
    const b = fingerprintToolCall("write_file", { path: "x.ts" });
    expect(a).not.toBe(b);
  });

  test("max_lines is normalized away (capacity cap)", () => {
    const a = fingerprintToolCall("read_file", { path: "x.ts", max_lines: 200 });
    const b = fingerprintToolCall("read_file", { path: "x.ts", max_lines: 500 });
    expect(a).toBe(b);
  });

  test("max_results / max_chars / max_depth are normalized away", () => {
    const a = fingerprintToolCall("search_code", { query: "foo", max_results: 50 });
    const b = fingerprintToolCall("search_code", { query: "foo", max_results: 200 });
    expect(a).toBe(b);
  });

  test("string args are trimmed", () => {
    const a = fingerprintToolCall("internet_search", { query: "claude api" });
    const b = fingerprintToolCall("internet_search", { query: "  claude api  " });
    expect(a).toBe(b);
  });

  test("key order does not affect the fingerprint", () => {
    const a = fingerprintToolCall("exec_command", { command: "ls", cwd: "." });
    const b = fingerprintToolCall("exec_command", { cwd: ".", command: "ls" });
    expect(a).toBe(b);
  });

  test("shell noise `2>/dev/null` is stripped from exec_command", () => {
    const a = fingerprintToolCall("exec_command", { command: "cat foo.txt" });
    const b = fingerprintToolCall("exec_command", { command: "cat foo.txt 2>/dev/null" });
    expect(a).toBe(b);
  });

  test("`head -n N foo` collides with `cat foo`", () => {
    const a = fingerprintToolCall("exec_command", { command: "cat foo.txt" });
    const b = fingerprintToolCall("exec_command", { command: "head -n 50 foo.txt" });
    expect(a).toBe(b);
  });

  test("trailing `| head -n N` is stripped", () => {
    const a = fingerprintToolCall("exec_command", { command: "cat foo.txt" });
    const b = fingerprintToolCall("exec_command", { command: "cat foo.txt | head -n 80" });
    expect(a).toBe(b);
  });

  test("genuinely different commands do NOT collide", () => {
    const a = fingerprintToolCall("exec_command", { command: "cat foo.txt" });
    const b = fingerprintToolCall("exec_command", { command: "cat bar.txt" });
    expect(a).not.toBe(b);
  });

  test("missing args object is handled", () => {
    const a = fingerprintToolCall("noop", null);
    const b = fingerprintToolCall("noop", undefined);
    const c = fingerprintToolCall("noop", {});
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  test("nested object args are sorted deterministically", () => {
    const a = fingerprintToolCall("save_memory", { content: "x", tags: ["b", "a"] });
    const b = fingerprintToolCall("save_memory", { tags: ["b", "a"], content: "x" });
    expect(a).toBe(b);
  });
});
