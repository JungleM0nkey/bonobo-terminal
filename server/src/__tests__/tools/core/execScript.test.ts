import { describe, it, expect, beforeAll, afterAll } from "bun:test";
// Ensure the tool is registered by importing the tools barrel.
import "../../../tools/index.js";
import * as toolExec from "../../../services/tools/toolExecutor.js";
import { __setDbPathForTest } from "../../../services/stores/projectStore.js";

// Isolate the projects DB so the auto-tracker (fire-and-forget from
// toolExecutor) can't bleed `echo hello` rows into ~/.bonobo-terminal/projects.db.
beforeAll(() => __setDbPathForTest(":memory:"));
afterAll(() => __setDbPathForTest(null));

async function callExecScript(args: Record<string, unknown>) {
  const toolCall = { id: "test", name: "exec_script", arguments: args };
  const result = await toolExec.executeTool("test-conv", toolCall, undefined, { skipApproval: true });
  return result.content;
}

describe("exec_script: validation", () => {
  it("errors when neither script nor commands is provided", async () => {
    const result = await callExecScript({});
    expect(String(result).toLowerCase()).toContain("provide");
  });

  it("errors when both script and commands are provided", async () => {
    const result = await callExecScript({ script: "echo a", commands: ["echo b"] });
    expect(String(result).toLowerCase()).toContain("exactly one");
  });

  it("errors when commands is an empty array", async () => {
    const result = await callExecScript({ commands: [] });
    expect(String(result).toLowerCase()).toContain("non-empty");
  });
});

describe("exec_script: script mode (existing behavior preserved)", () => {
  it("runs a simple script and returns output", async () => {
    const result = await callExecScript({ script: "echo hello" });
    expect(String(result)).toContain("hello");
    expect(String(result)).toContain("exit code: 0");
  });
});

describe("exec_script: commands mode (absorbed from batch_commands)", () => {
  it("runs each command and returns structured per-command output", async () => {
    const result = await callExecScript({ commands: ["echo a", "echo b"] });
    expect(String(result)).toContain("echo a");
    expect(String(result)).toContain("echo b");
    expect(String(result)).toMatch(/exit_code:\s*0/);
  });

  it("stops on first failure when stop_on_error is true (default)", async () => {
    const result = await callExecScript({ commands: ["echo a", "false", "echo c"] });
    expect(String(result)).toContain("echo a");
    expect(String(result)).toContain("false");
    expect(String(result)).not.toContain("echo c");
  });

  it("continues past failures when stop_on_error is false", async () => {
    const result = await callExecScript({ commands: ["echo a", "false", "echo c"], stop_on_error: false });
    expect(String(result)).toContain("echo a");
    expect(String(result)).toContain("false");
    expect(String(result)).toContain("echo c");
  });
});
