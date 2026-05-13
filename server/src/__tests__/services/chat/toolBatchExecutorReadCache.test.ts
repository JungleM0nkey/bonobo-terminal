/**
 * Integration tests for read-cache + within-batch dedup in toolBatchExecutor
 * (Phases B1, B2, B3, C1, C2). Uses a stub executeTool so we don't have to
 * spin up the whole approval/SSE/PTY stack.
 */

import { describe, it, expect, beforeAll } from "bun:test";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { executeToolBatch } from "../../../services/chat/round/toolBatchExecutor.js";
import { RoundStateStore } from "../../../services/chat/round/roundState.js";
import { getSessionState } from "../../../services/sessionState.js";
import type { ToolCall, ToolResult } from "../../../types/index.js";

const TEST_DIR = join(import.meta.dir, "../../.read-cache-sandbox");
const CONV_ID = "read-cache-test";

beforeAll(() => {
  mkdirSync(TEST_DIR, { recursive: true });
  writeFileSync(join(TEST_DIR, "app.js"), "line1\nline2\nline3\n");
  writeFileSync(join(TEST_DIR, "other.js"), "other1\nother2\n");
  getSessionState(CONV_ID, TEST_DIR);
});

/** Drive executeToolBatch with a stub executor that records what was actually
 *  dispatched, so we can assert which calls hit the cache vs. went through. */
async function runBatch(
  state: RoundStateStore,
  toolCalls: ToolCall[],
): Promise<{ dispatched: string[]; messages: Array<{ tool_call_id?: string; content: string }> }> {
  const dispatched: string[] = [];
  const stubExecutor = async (
    _convId: string,
    tc: ToolCall,
  ): Promise<ToolResult> => {
    dispatched.push(tc.id);
    if (tc.name === "read_file") {
      const p = String(tc.arguments.path ?? "");
      const real = join(TEST_DIR, p);
      const content = await Bun.file(real).text();
      return { toolCallId: tc.id, content, status: "success" };
    }
    if (tc.name === "exec_command") {
      const cmd = String(tc.arguments.command ?? "");
      // Pretend the cat happened — but we shouldn't be called for cached files.
      const match = cmd.match(/^cat\s+(\S+)/);
      if (match) {
        const real = join(TEST_DIR, match[1]);
        const content = await Bun.file(real).text();
        return { toolCallId: tc.id, content, status: "success" };
      }
      return { toolCallId: tc.id, content: "ok", status: "success" };
    }
    if (tc.name === "write_file") {
      const p = String(tc.arguments.path ?? "");
      const real = join(TEST_DIR, p);
      writeFileSync(real, String(tc.arguments.content ?? ""));
      return { toolCallId: tc.id, content: "ok", status: "success" };
    }
    return { toolCallId: tc.id, content: "stub", status: "success" };
  };

  const writeSSE = async () => {}; // discard
  const ctx: Parameters<typeof executeToolBatch>[3] = {
    conversationId: CONV_ID,
    logTag: "[test]",
    isLocalRequest: false,
    isRemote: true,
    stallTimeoutMs: 999_999,
  };
  const toolCtx = { conversationId: CONV_ID };
  const abortCtrl = new AbortController();
  await executeToolBatch(
    toolCalls,
    state,
    toolCtx,
    ctx,
    abortCtrl,
    null, // no telemetry round
    writeSSE,
    { executeTool: stubExecutor },
  );
  const messages = state.getMessages().map((m) => ({
    tool_call_id: (m as { tool_call_id?: string }).tool_call_id,
    content: typeof m.content === "string" ? m.content : "",
  }));
  return { dispatched, messages };
}

describe("read cache — B1 cross-round behavior", () => {
  it("second read of same path returns receipt (no second dispatch)", async () => {
    const state = new RoundStateStore([]);
    state.setRoundNumber(1);
    state.startReadRoundBucket();
    await runBatch(state, [
      { id: "r1", name: "read_file", arguments: { path: "app.js" } },
    ]);
    state.setRoundNumber(2);
    state.startReadRoundBucket();
    const r = await runBatch(state, [
      { id: "r2", name: "read_file", arguments: { path: "app.js" } },
    ]);
    expect(r.dispatched).toEqual([]); // second call cached, not dispatched
    const last = r.messages[r.messages.length - 1];
    expect(last.tool_call_id).toBe("r2");
    expect(last.content).toContain("[DUPLICATE READ]");
    expect(last.content).toContain("round 1");
    expect(state.getReadCacheHits()).toBe(1);
    expect(state.getReadCacheReceipts()).toBe(1);
  });

  it("read → write → read returns fresh bytes (mtime changed)", async () => {
    const state = new RoundStateStore([]);
    state.setRoundNumber(1);
    state.startReadRoundBucket();
    await runBatch(state, [
      { id: "r1", name: "read_file", arguments: { path: "app.js" } },
    ]);
    // Force mtime to advance.
    await new Promise((res) => setTimeout(res, 15));
    state.setRoundNumber(2);
    state.startReadRoundBucket();
    await runBatch(state, [
      { id: "w1", name: "write_file", arguments: { path: "app.js", content: "v2\n" } },
    ]);
    state.setRoundNumber(3);
    state.startReadRoundBucket();
    const r = await runBatch(state, [
      { id: "r2", name: "read_file", arguments: { path: "app.js" } },
    ]);
    expect(r.dispatched).toEqual(["r2"]); // dispatched after write invalidated cache
    const last = r.messages[r.messages.length - 1];
    expect(last.tool_call_id).toBe("r2");
    expect(last.content).not.toContain("[DUPLICATE READ]");
    expect(last.content).toContain("v2");
  });

  it("different paths both return bytes (no dedup)", async () => {
    const state = new RoundStateStore([]);
    state.setRoundNumber(1);
    state.startReadRoundBucket();
    const r = await runBatch(state, [
      { id: "a", name: "read_file", arguments: { path: "app.js" } },
      { id: "b", name: "read_file", arguments: { path: "other.js" } },
    ]);
    expect(r.dispatched.sort()).toEqual(["a", "b"]);
  });
});

describe("read cache — B2 cross-tool (cat → read_file collision)", () => {
  it("cat /x after read_file /x returns receipt", async () => {
    const state = new RoundStateStore([]);
    state.setRoundNumber(1);
    state.startReadRoundBucket();
    // Restore file from prior test before reading.
    writeFileSync(join(TEST_DIR, "app.js"), "line1\nline2\nline3\n");
    await runBatch(state, [
      { id: "r1", name: "read_file", arguments: { path: "app.js" } },
    ]);
    state.setRoundNumber(2);
    state.startReadRoundBucket();
    const r = await runBatch(state, [
      { id: "c1", name: "exec_command", arguments: { command: "cat app.js" } },
    ]);
    expect(r.dispatched).toEqual([]); // cat collided with read_file from round 1
    expect(r.messages[r.messages.length - 1].content).toContain("[DUPLICATE READ]");
  });
});

describe("read cache — B3 sed line ranges", () => {
  it("sed -n 'A,Bp' after read_file returns receipt mentioning the range", async () => {
    const state = new RoundStateStore([]);
    state.setRoundNumber(1);
    state.startReadRoundBucket();
    writeFileSync(join(TEST_DIR, "app.js"), Array.from({ length: 200 }, (_, i) => `line${i}`).join("\n"));
    await runBatch(state, [
      { id: "r1", name: "read_file", arguments: { path: "app.js" } },
    ]);
    state.setRoundNumber(2);
    state.startReadRoundBucket();
    const r = await runBatch(state, [
      { id: "s1", name: "exec_command", arguments: { command: "sed -n '10,50p' app.js" } },
    ]);
    expect(r.dispatched).toEqual([]);
    const last = r.messages[r.messages.length - 1].content;
    expect(last).toContain("lines 10");
    expect(last).toContain("50");
  });
});

describe("within-batch dedup — C1", () => {
  it("two identical read_file calls in same batch: first executes, second returns within-batch receipt", async () => {
    const state = new RoundStateStore([]);
    state.setRoundNumber(1);
    state.startReadRoundBucket();
    writeFileSync(join(TEST_DIR, "app.js"), "v3\n");
    const r = await runBatch(state, [
      { id: "a", name: "read_file", arguments: { path: "app.js" } },
      { id: "b", name: "read_file", arguments: { path: "app.js" } },
    ]);
    expect(r.dispatched).toEqual(["a"]); // only the first executes
    const bMsg = r.messages.find((m) => m.tool_call_id === "b");
    expect(bMsg?.content).toContain("[DUPLICATE IN BATCH]");
    expect(state.getParallelBatchDuplicatesPrevented()).toBe(1);
  });

  it("cross-tool within-batch collision (read_file + cat)", async () => {
    const state = new RoundStateStore([]);
    state.setRoundNumber(1);
    state.startReadRoundBucket();
    writeFileSync(join(TEST_DIR, "app.js"), "v4\n");
    const r = await runBatch(state, [
      { id: "rf", name: "read_file", arguments: { path: "app.js" } },
      { id: "cat", name: "exec_command", arguments: { command: "cat app.js" } },
    ]);
    expect(r.dispatched).toEqual(["rf"]);
    const catMsg = r.messages.find((m) => m.tool_call_id === "cat");
    expect(catMsg?.content).toContain("[DUPLICATE IN BATCH]");
  });
});

describe("write dedup — C2", () => {
  it("two identical write_file calls across rounds: second returns receipt", async () => {
    const state = new RoundStateStore([]);
    state.setRoundNumber(1);
    state.startReadRoundBucket();
    await runBatch(state, [
      { id: "w1", name: "write_file", arguments: { path: "app.js", content: "same\n" } },
    ]);
    state.setRoundNumber(2);
    state.startReadRoundBucket();
    const r = await runBatch(state, [
      { id: "w2", name: "write_file", arguments: { path: "app.js", content: "same\n" } },
    ]);
    expect(r.dispatched).toEqual([]);
    expect(r.messages[r.messages.length - 1].content).toContain("[DUPLICATE WRITE]");
  });

  it("different content executes normally", async () => {
    const state = new RoundStateStore([]);
    state.setRoundNumber(1);
    state.startReadRoundBucket();
    await runBatch(state, [
      { id: "w1", name: "write_file", arguments: { path: "app.js", content: "A\n" } },
    ]);
    state.setRoundNumber(2);
    state.startReadRoundBucket();
    const r = await runBatch(state, [
      { id: "w2", name: "write_file", arguments: { path: "app.js", content: "B\n" } },
    ]);
    expect(r.dispatched).toEqual(["w2"]);
  });
});
