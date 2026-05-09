import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { ptyManager, GLOBAL_SESSION_KEY, type TerminalBlock } from "../../services/ptyManager.js";
import { osc633 } from "../../utils/osc633.js";

// Track archiveConversation calls so we can assert global sessions skip it.
const archiveCalls: string[] = [];
mock.module("../../services/conversationArchiver.js", () => ({
  archiveConversation: async (convId: string) => {
    archiveCalls.push(convId);
  },
}));

const CONV = "test-pty-conv";

describe("PtyManager block ring + parser", () => {
  beforeEach(() => {
    ptyManager._createSessionForTest(CONV);
  });

  afterEach(() => {
    ptyManager.destroySession(CONV);
  });

  function inject(chunk: string): void {
    ptyManager._injectChunkForTest(CONV, chunk);
  }

  it("builds a shell block from A/E/C/output/D", () => {
    inject(osc633.A());
    inject(osc633.E("ls -la"));
    inject(osc633.C());
    inject("file1\nfile2\n");
    inject(osc633.D(0));

    const blocks = ptyManager.getBlocks(CONV);
    expect(blocks.length).toBe(1);
    const b = blocks[0]!;
    expect(b.kind).toBe("shell");
    expect(b.command).toBe("ls -la");
    expect(b.exitCode).toBe(0);
    expect(b.output).toContain("file1");
    expect(b.endedAt).toBeDefined();
  });

  it("captures cwd from P", () => {
    inject(osc633.A());
    inject(osc633.E("pwd"));
    inject(osc633.C());
    inject("/tmp\n");
    inject(osc633.P("Cwd", "/tmp"));
    inject(osc633.D(0));

    const blocks = ptyManager.getBlocks(CONV);
    expect(blocks[0]!.cwd).toBe("/tmp");
  });

  it("builds a tool block from T", () => {
    inject(osc633.T("tool", "call-1", { name: "exec_command", cmd: "git status" }));
    inject(osc633.C());
    inject("On branch main\n");
    inject(osc633.D(0));

    const blocks = ptyManager.getBlocks(CONV);
    expect(blocks.length).toBe(1);
    const b = blocks[0]!;
    expect(b.kind).toBe("tool");
    expect(b.id).toBe("call-1");
    expect(b.toolName).toBe("exec_command");
    expect(b.command).toBe("git status");
    expect(b.exitCode).toBe(0);
    expect(b.output).toContain("On branch main");
  });

  it("approval block tracks state transitions on the same id", () => {
    inject(
      osc633.T("approval", "call-2", { name: "exec_command", cmd: "rm -rf /", state: "pending" }),
    );
    let blocks = ptyManager.getBlocks(CONV, { kind: "approval" });
    expect(blocks.length).toBe(1);
    expect(blocks[0]!.approvalState).toBe("pending");
    expect(blocks[0]!.endedAt).toBeUndefined();

    inject(osc633.T("approval", "call-2", { state: "denied" }));
    blocks = ptyManager.getBlocks(CONV, { kind: "approval" });
    expect(blocks.length).toBe(1); // still one, mutated in place
    expect(blocks[0]!.approvalState).toBe("denied");
    expect(blocks[0]!.endedAt).toBeDefined();
  });

  it("handles split frames across chunks", () => {
    const full = osc633.A() + osc633.E("echo hi") + osc633.C() + "hi\n" + osc633.D(0);
    // Slice mid-OSC for one of the frames.
    const a = full.slice(0, 8);
    const b = full.slice(8);
    inject(a);
    inject(b);
    const blocks = ptyManager.getBlocks(CONV);
    expect(blocks.length).toBe(1);
    expect(blocks[0]!.command).toBe("echo hi");
    expect(blocks[0]!.output).toContain("hi");
  });

  it("query filters: kind, since, toolName, limit", () => {
    // Inject a deterministic clock so `since` filtering is reproducible
    // without sleeping (CLAUDE.md: tests must be deterministic, each <1s).
    let mockNow = 1000;
    ptyManager._setNowForTest(() => mockNow);

    try {
      mockNow = 1000;
      inject(osc633.A());
      inject(osc633.E("a"));
      inject(osc633.D(0));

      mockNow = 2000;
      const cutoff = 1500;

      inject(osc633.T("tool", "t-1", { name: "exec_command" }));
      inject(osc633.D(1));

      mockNow = 3000;
      inject(osc633.T("tool", "t-2", { name: "exec_script" }));
      inject(osc633.D(0));

      const all = ptyManager.getBlocks(CONV);
      expect(all.length).toBe(3);

      const tools = ptyManager.getBlocks(CONV, { kind: "tool" });
      expect(tools.map((b) => b.id)).toEqual(["t-1", "t-2"]);

      const since = ptyManager.getBlocks(CONV, { since: cutoff });
      expect(since.every((b) => b.startedAt >= cutoff)).toBe(true);
      expect(since.length).toBe(2);

      const byTool = ptyManager.getBlocks(CONV, { toolName: "exec_script" });
      expect(byTool.length).toBe(1);
      expect(byTool[0]!.id).toBe("t-2");

      const limited = ptyManager.getBlocks(CONV, { limit: 1 });
      expect(limited.length).toBe(1);
      expect(limited[0]!.id).toBe("t-2"); // most recent
    } finally {
      ptyManager._setNowForTest(Date.now);
    }
  });

  it("evicts oldest blocks when ring exceeds 200", () => {
    for (let i = 0; i < 250; i++) {
      inject(osc633.T("tool", `t-${i}`, { name: "x" }));
      inject(osc633.D(0));
    }
    const blocks = ptyManager.getBlocks(CONV, { limit: 100 });
    // Most recent 100 of the 200-cap ring → t-150..t-249
    expect(blocks[0]!.id).toBe("t-150");
    expect(blocks[blocks.length - 1]!.id).toBe("t-249");
  });

  it("scrollback excludes OSC 633 bytes", () => {
    inject(osc633.A());
    inject(osc633.E("echo plain"));
    inject(osc633.C());
    inject("hello\nworld\n");
    inject(osc633.D(0));

    const sb = ptyManager.getScrollback(CONV, 100);
    expect(sb).toContain("hello");
    expect(sb).toContain("world");
    expect(sb).not.toContain("\x1b]633");
  });

  it("listeners receive the FULL chunk (OSC included)", () => {
    const received: string[] = [];
    ptyManager.onData(CONV, (d) => received.push(d));
    const chunk = osc633.A() + "x";
    inject(chunk);
    expect(received.join("")).toContain("\x1b]633;A");
    expect(received.join("")).toContain("x");
  });

  it("D before any open block is a no-op", () => {
    inject(osc633.D(0));
    expect(ptyManager.getBlocks(CONV).length).toBe(0);
  });

  it("output cap prevents unbounded block growth", () => {
    inject(osc633.A());
    inject(osc633.E("yes"));
    inject(osc633.C());
    // 32 KB of input — cap is 16 KB.
    inject("a".repeat(32 * 1024));
    inject(osc633.D(0));
    const block = ptyManager.getBlocks(CONV)[0]!;
    expect(block.output.length).toBe(16 * 1024);
  });

  it("legacy getScrollback still works alongside getBlocks", () => {
    inject("plain text\n");
    expect(ptyManager.getScrollback(CONV, 10)).toBe("plain text");
    expect(ptyManager.getBlocks(CONV).length).toBe(0); // no OSC, no block
  });

  it("getBlocks for unknown convId returns empty", () => {
    expect(ptyManager.getBlocks("does-not-exist")).toEqual([]);
  });

  it("an A frame mid-tool-block does NOT prematurely finalize the tool block", () => {
    // Race protection: if the shell emits a prompt-start (e.g. the user
    // presses Enter) while a tool is mid-execution, the tool block must
    // remain open so its eventual D carries the right exit code.
    inject(osc633.T("tool", "long-running", { name: "exec_command" }));
    inject(osc633.C());
    inject("partial output...\n");
    inject(osc633.A()); // shell prompt fires unexpectedly — must be dropped
    inject("more output\n");
    inject(osc633.D(0)); // tool finishes properly

    const blocks = ptyManager.getBlocks(CONV);
    expect(blocks.length).toBe(1);
    expect(blocks[0]!.kind).toBe("tool");
    expect(blocks[0]!.id).toBe("long-running");
    expect(blocks[0]!.exitCode).toBe(0);
    expect(blocks[0]!.output).toContain("partial output");
    expect(blocks[0]!.output).toContain("more output");
  });

  it("starting a new shell block while one is open finalizes the previous", () => {
    inject(osc633.A());
    inject(osc633.E("first"));
    // No D — start a new prompt anyway:
    inject(osc633.A());
    inject(osc633.E("second"));
    inject(osc633.D(0));
    const blocks = ptyManager.getBlocks(CONV);
    expect(blocks.length).toBe(2);
    expect(blocks[0]!.command).toBe("first");
    expect(blocks[0]!.exitCode).toBeUndefined(); // finalized without exit
    expect(blocks[1]!.command).toBe("second");
    expect(blocks[1]!.exitCode).toBe(0);
  });
});

describe("PtyManager auto-prompt-after-tool", () => {
  // Tools mirror their output via writeOutput, but bash never sees it — so
  // bash never re-emits PS1 + OSC A. The user is left looking at tool
  // output with no input line. After each tool block finalizes (its OSC D
  // arrives), we poke bash's stdin with `\n` so its DEBUG/PROMPT_COMMAND
  // hooks fire and a fresh prompt is rendered.
  const C = "auto-prompt";
  beforeEach(() => ptyManager._createSessionForTest(C));
  afterEach(() => ptyManager.destroySession(C));

  it("writes `\\n` to PTY stdin when a tool block finalizes", () => {
    ptyManager.writeOutput(C, osc633.T("tool", "t1", { name: "exec_command" }));
    ptyManager.writeOutput(C, osc633.C());
    ptyManager.writeOutput(C, "ok\n");
    ptyManager.writeOutput(C, osc633.D(0));
    expect(ptyManager._getStubWritesForTest(C)).toContain("\n");
  });

  it("does NOT poke bash when a SHELL block finalizes (bash already prompts)", () => {
    ptyManager._injectChunkForTest(C, osc633.A());
    ptyManager._injectChunkForTest(C, osc633.E("ls"));
    ptyManager._injectChunkForTest(C, osc633.C());
    ptyManager._injectChunkForTest(C, "file1\nfile2\n");
    ptyManager._injectChunkForTest(C, osc633.D(0));
    expect(ptyManager._getStubWritesForTest(C)).not.toContain("\n");
  });

  it("does NOT poke bash for approval blocks (transient state, no shell side effect)", () => {
    ptyManager._injectChunkForTest(
      C,
      osc633.T("approval", "a1", { name: "exec_command", state: "pending" }),
    );
    ptyManager._injectChunkForTest(
      C,
      osc633.T("approval", "a1", { state: "granted" }),
    );
    expect(ptyManager._getStubWritesForTest(C)).not.toContain("\n");
  });
});

describe("PtyManager misc", () => {
  it("getSession returns null for unknown convId", () => {
    expect(ptyManager.getSession("nope")).toBeNull();
  });

  it("destroySession is idempotent", () => {
    ptyManager._createSessionForTest("d-test");
    ptyManager.destroySession("d-test");
    ptyManager.destroySession("d-test"); // should not throw
    expect(ptyManager.getSession("d-test")).toBeNull();
  });

  it("write to unknown convId is a no-op", () => {
    expect(() => ptyManager.write("nope", "hi")).not.toThrow();
  });

  it("resize to unknown convId is a no-op", () => {
    expect(() => ptyManager.resize("nope", 80, 24)).not.toThrow();
  });
});

describe("PtyManager global session", () => {
  // The reserved global key powers the "no conversation active" terminal —
  // standard create/destroy works on it but conversation-lifecycle hooks
  // (archival) are skipped.
  it("exports the reserved key as the documented sentinel", () => {
    expect(GLOBAL_SESSION_KEY).toBe("__global__");
  });

  it("createSession/destroySession round-trip without throwing", () => {
    ptyManager._createSessionForTest(GLOBAL_SESSION_KEY);
    expect(ptyManager.getSession(GLOBAL_SESSION_KEY)).not.toBeNull();
    ptyManager.destroySession(GLOBAL_SESSION_KEY);
    expect(ptyManager.getSession(GLOBAL_SESSION_KEY)).toBeNull();
  });

  it("destroySession does NOT call archiveConversation for the global key", () => {
    archiveCalls.length = 0;
    ptyManager._createSessionForTest(GLOBAL_SESSION_KEY);
    ptyManager.destroySession(GLOBAL_SESSION_KEY);
    expect(archiveCalls).not.toContain(GLOBAL_SESSION_KEY);
  });

  it("destroySession DOES call archiveConversation for a normal conv key", () => {
    archiveCalls.length = 0;
    const C = "real-conv-id";
    ptyManager._createSessionForTest(C);
    ptyManager.destroySession(C);
    expect(archiveCalls).toContain(C);
  });
});

// Type-only sanity check that the public TerminalBlock type is exported.
const _typeCheck: TerminalBlock = { id: "x", kind: "shell", output: "", startedAt: 0 };
void _typeCheck;
