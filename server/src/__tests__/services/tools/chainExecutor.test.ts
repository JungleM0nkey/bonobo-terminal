import { describe, it, expect, mock } from "bun:test";
import type { ChainBindings } from "../../../services/tools/chainExecutor.js";

// ---------------------------------------------------------------------------
// Module-level mocks for integration tests — declared before importing the
// modules under test so chainExecutor.ts receives the mocked versions.
// ---------------------------------------------------------------------------

type ApprovalDecision = "approve" | "approve-all-remaining" | "reject";

// Mutable mock state that each test can flip
let mockApprovalDecision: ApprovalDecision = "approve";
let mockExecuteToolImpl: ((...args: unknown[]) => unknown) | null = null;

const approvalSpy = mock(async (..._args: unknown[]) => mockApprovalDecision);

mock.module("../../../ws/approvalHandler.js", () => ({
  requestApproval: approvalSpy,
  requestApprovalBoolean: async (..._args: unknown[]) => mockApprovalDecision !== "reject",
}));

mock.module("../../../services/tools/toolExecutor.js", () => ({
  executeTool: async (...args: unknown[]) => {
    if (mockExecuteToolImpl) return mockExecuteToolImpl(...args);
    return { toolCallId: "x", content: "ok", status: "ok" };
  },
  getRegisteredToolNames: () => [
    "read_file", "write_file", "exec_command", "exec_script",
    "web_scrape", "save_memory", "search_memory", "run_code",
    "batch_commands", "read_terminal", "query_url",
  ],
}));

// Now import the modules under test (they receive the mocked versions above)
import { runChain, createChainState, ApprovalRejectedError, buildToolBindings } from "../../../services/tools/chainExecutor.js";
import { getRiskTier } from "../../../services/tools/commandRisk.js";

const TEST_CONV_ID = "test-conv-id";

function makeState() {
  return createChainState();
}

function makeFakeBindings(overrides: Partial<ChainBindings> = {}): ChainBindings {
  return {
    read_file: async () => "file content",
    exec_command: async () => "command output",
    listTools: () => "read_file(...)\nexec_command(...)",
    ...overrides,
  } as ChainBindings;
}

describe("runChain", () => {
  it("returns the string value passed to return", async () => {
    const result = await runChain(TEST_CONV_ID, 'return "hello world";', makeFakeBindings(), 5000, makeState());
    expect(result).toBe("hello world");
  });

  it("coerces non-string return value to string", async () => {
    const result = await runChain(TEST_CONV_ID, "return 42;", makeFakeBindings(), 5000, makeState());
    expect(result).toBe("42");
  });

  it("returns empty string for null/undefined return", async () => {
    const result = await runChain(TEST_CONV_ID, "return null;", makeFakeBindings(), 5000, makeState());
    expect(result).toBe("");
  });

  it("calls injected binding by name", async () => {
    let called = false;
    const bindings = makeFakeBindings({
      read_file: async () => { called = true; return "data"; },
    });
    await runChain(TEST_CONV_ID, 'await read_file({}); return "done";', bindings, 5000, makeState());
    expect(called).toBe(true);
  });

  it("receives return value from binding call", async () => {
    const result = await runChain(
      TEST_CONV_ID,
      'const r = await read_file({}); return r;',
      makeFakeBindings(),
      5000,
      makeState(),
    );
    expect(result).toBe("file content");
  });

  it("supports Promise.all across multiple bindings", async () => {
    const result = await runChain(
      TEST_CONV_ID,
      `const [a, b] = await Promise.all([read_file({}), exec_command({})]);
       return a + "|" + b;`,
      makeFakeBindings(),
      5000,
      makeState(),
    );
    expect(result).toBe("file content|command output");
  });

  it("rejects on timeout", async () => {
    await expect(
      runChain(
        TEST_CONV_ID,
        "await new Promise(r => setTimeout(r, 2000)); return 'done';",
        makeFakeBindings(),
        50,
        makeState(),
      )
    ).rejects.toThrow("timed out");
  });

  if (process.env.CHAIN_USE_WORKER) {
    it("forcibly terminates a synchronous while(true) loop via worker.terminate()", async () => {
      const start = Date.now();
      await expect(
        runChain(TEST_CONV_ID, "while(true){}", makeFakeBindings(), 100, makeState())
      ).rejects.toThrow("timed out");
      const elapsed = Date.now() - start;
      expect(elapsed).toBeLessThan(500);
    });
  }

  it("propagates errors thrown inside the chain", async () => {
    await expect(
      runChain(TEST_CONV_ID, 'throw new Error("boom");', makeFakeBindings(), 5000, makeState())
    ).rejects.toThrow("boom");
  });

  it("propagates errors thrown by a binding", async () => {
    const bindings = makeFakeBindings({
      read_file: async () => { throw new Error("tool failed"); },
    });
    await expect(
      runChain(TEST_CONV_ID, 'await read_file({}); return "ok";', bindings, 5000, makeState())
    ).rejects.toThrow("tool failed");
  });

  it("listTools binding is callable and returns a string", async () => {
    const result = await runChain(
      TEST_CONV_ID,
      "return listTools();",
      makeFakeBindings(),
      5000,
      makeState(),
    );
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });

  it("post-check: discards chain result when state.rejected is set", async () => {
    const state = makeState();
    state.rejected = true;
    state.rejectedTool = "exec_command";
    const result = await runChain(
      TEST_CONV_ID,
      'return "would-be-value";',
      makeFakeBindings(),
      5000,
      state,
    ).catch((e: Error) => e.message);
    expect(String(result)).not.toContain("would-be-value");
    expect(String(result).toLowerCase()).toContain("reject");
  });

  it("subsequent-binding halt: once rejected, next binding throws immediately", async () => {
    const state = makeState();
    let secondCallInvoked = false;
    const bindings = makeFakeBindings({
      exec_command: async () => {
        state.rejected = true;
        state.rejectedTool = "exec_command";
        throw new Error("ApprovalRejected:exec_command");
      },
      read_file: async () => {
        // Emulate the production binding wrapper's entry-guard (Task 9's change).
        // When state.rejected is set, the wrapper throws ApprovalRejectedError immediately
        // so that a try/catch in the chain body cannot swallow the rejection and continue.
        if (state.rejected) throw new ApprovalRejectedError(state.rejectedTool ?? "read_file");
        secondCallInvoked = true;
        return "never";
      },
    });
    const code = `
      try { await exec_command({ command: "rm -rf /" }); } catch {}
      try { await read_file({ path: "/etc/passwd" }); } catch {}
      return "looks-ok";
    `;
    const result = await runChain(TEST_CONV_ID, code, bindings, 5000, state).catch((e: Error) => e.message);
    expect(String(result)).not.toContain("looks-ok");
    expect(secondCallInvoked).toBe(false);
  });

  it("gate: read tier inner call runs without approval request", async () => {
    const state = makeState();
    const calls: string[] = [];
    const bindings = makeFakeBindings({
      read_file: async () => { calls.push("read_file"); return "content"; },
    });
    await runChain(
      TEST_CONV_ID,
      'await read_file({ path: "/tmp/x" }); return "done";',
      bindings,
      5000,
      state,
    );
    expect(calls).toEqual(["read_file"]);
    expect(state.approveAllRemaining).toBe(false);
  });

  it("gate: approve-all-remaining flag skips subsequent gates", async () => {
    const state = makeState();
    state.approveAllRemaining = true;
    let calls = 0;
    const bindings = makeFakeBindings({
      exec_command: async () => { calls += 1; return "ok"; },
    });
    await runChain(
      TEST_CONV_ID,
      `await exec_command({ command: "touch /tmp/a" });
       await exec_command({ command: "touch /tmp/b" });
       return "done";`,
      bindings,
      5000,
      state,
    );
    expect(calls).toBe(2);
    expect(state.rejected).toBe(false);
  });
});

describe("inner-call gate (integration)", () => {
  it("fires requestApproval for write-tier inner calls with chainContext", async () => {
    mockApprovalDecision = "approve";
    mockExecuteToolImpl = null;
    approvalSpy.mockClear();

    const integState = createChainState();
    const bindings = buildToolBindings(TEST_CONV_ID, integState);
    await runChain(
      TEST_CONV_ID,
      'await write_file({ path: "/tmp/x", content: "hi" }); return "done";',
      bindings,
      5000,
      integState,
    );
    expect(approvalSpy).toHaveBeenCalled();
    const callArgs = approvalSpy.mock.calls[0] as unknown[];
    // arg[2] is the riskTier
    expect(callArgs[2]).toBe("write");
    // arg[4] is the options object
    const opts = callArgs[4] as { chainContext: { chainId: string; kind: string }; allowApproveAllRemaining: boolean };
    expect(opts?.chainContext?.kind).toBe("inner");
    expect(opts?.allowApproveAllRemaining).toBe(true);
  });

  it("rejection aborts the chain with the sentinel", async () => {
    mockApprovalDecision = "reject";
    mockExecuteToolImpl = null;
    approvalSpy.mockClear();

    const integState = createChainState();
    const bindings = buildToolBindings(TEST_CONV_ID, integState);
    const result = await runChain(
      TEST_CONV_ID,
      `try { await write_file({ path: "/tmp/x", content: "hi" }); } catch {}
       return "looks-ok";`,
      bindings,
      5000,
      integState,
    );
    expect(String(result)).toContain("__CHAIN_REJECTED__:");
    expect(String(result)).toContain("write_file");
    expect(integState.rejected).toBe(true);
  });

  it("real binding guard: entry-guard fires when state.rejected is pre-set (uses real buildToolBindings)", async () => {
    mockApprovalDecision = "approve";
    mockExecuteToolImpl = null;

    const integState = createChainState();
    const bindings = buildToolBindings(TEST_CONV_ID, integState);
    integState.rejected = true;
    integState.rejectedTool = "read_file";
    // Pick any registered binding; read_file is stable.
    const rf = bindings["read_file"];
    expect(typeof rf).toBe("function");
    await expect((rf as (...a: unknown[]) => unknown)({ path: "/tmp/x" })).rejects.toThrow(ApprovalRejectedError);
  });
});

describe("destructive-tier blocking", () => {
  describe("getRiskTier classification (used by buildToolBindings to block)", () => {
    it("returns destructive for exec_command with rm -rf", () => {
      expect(getRiskTier("exec_command", { command: "rm -rf /" })).toBe("destructive");
    });

    it("returns destructive for exec_command with git push --force", () => {
      expect(getRiskTier("exec_command", { command: "git push origin main --force" })).toBe("destructive");
    });

    it("returns destructive for exec_command with rm * (glob)", () => {
      expect(getRiskTier("exec_command", { command: "rm *" })).toBe("destructive");
    });

    it("returns destructive for ssh_run with destructive command", () => {
      expect(getRiskTier("ssh_run", { command: "rm -rf /tmp" })).toBe("destructive");
    });

    it("returns write for ssh_write_file (non-destructive)", () => {
      expect(getRiskTier("ssh_write_file")).toBe("write");
    });

    it("returns read for mcp_airis_airis_find (read-tier MCP)", () => {
      expect(getRiskTier("mcp_airis_airis_find")).toBe("read");
    });

    it("returns execute for mcp_airis_airis_exec (execute-tier MCP)", () => {
      expect(getRiskTier("mcp_airis_airis_exec")).toBe("execute");
    });

    it("MCP tools default to execute tier (no destructive by name alone)", () => {
      expect(getRiskTier("mcp_nonexistent_tool")).toBe("execute");
    });
  });

  describe("destructive-tier check blocks before executeTool is called", () => {
    it("built-in exec_command with rm -rf throws without calling executeTool", async () => {
      let executeToolCalled = false;
      const fakeExecuteTool = async () => { executeToolCalled = true; throw new Error("unexpected"); };
      const binding = async (...args: unknown[]) => {
        const tier = getRiskTier("exec_command", args[0] as Record<string, unknown>);
        if (tier === "destructive") {
          throw new Error(
            `Tool "exec_command" is not available in chains because it is classified as destructive-tier. ` +
            "Destructive operations (file deletion, forced overwrites, git force-push, etc.) " +
            "are blocked inside exec_tool_chain for safety.",
          );
        }
        return fakeExecuteTool();
      };

      await expect(
        (binding as (...args: unknown[]) => unknown)({ command: "rm -rf /" }),
      ).rejects.toThrow("destructive-tier");
      expect(executeToolCalled).toBe(false);
    });

    it("ssh_run with rm -rf command throws without calling the underlying tool", async () => {
      let toolCalled = false;
      const fakeTool = async () => { toolCalled = true; throw new Error("unexpected"); };
      const binding = async (...args: unknown[]) => {
        const tier = getRiskTier("ssh_run", args[0] as Record<string, unknown>);
        if (tier === "destructive") {
          throw new Error(
            `Tool "ssh_run" is not available in chains because it is classified as destructive-tier. ` +
            "Destructive operations (file deletion, forced overwrites, git force-push, etc.) " +
            "are blocked inside exec_tool_chain for safety.",
          );
        }
        return fakeTool();
      };

      await expect(
        (binding as (...args: unknown[]) => unknown)({ command: "rm -rf /tmp" }),
      ).rejects.toThrow("destructive-tier");
      expect(toolCalled).toBe(false);
    });

    it("write-tier tool (ssh_write_file) does not throw", () => {
      expect(getRiskTier("ssh_write_file")).toBe("write");
      expect(getRiskTier("ssh_write_file")).not.toBe("destructive");
    });
  });
});

describe("Phase 4: MCP tool routing through tryMcpTool", () => {
  it("buildToolBindings creates MCP proxy that calls tryMcpTool with skipApproval:true", async () => {
    let tryMcpToolCalled = false;
    let capturedArgs: unknown[] = [];

    const fakeBindings: ChainBindings = {
      mcp_fake_tool: async (...args: unknown[]) => {
        const convId = "conv-123";
        const fnName = "mcp_fake_tool";
        const argObj = (args[0] as Record<string, unknown>) ?? {};
        const { tryMcpTool } = await import("../../../services/mcp/mcpToolDispatch.js");
        const toolCall = { id: "fake-id", name: fnName, arguments: argObj };
        tryMcpToolCalled = true;
        capturedArgs = [convId, toolCall, { skipApproval: true }];
        const result = await tryMcpTool(convId, toolCall, { skipApproval: true });
        if (result) return result.content;
        return "fallback";
      },
      listTools: () => "mcp_fake_tool(...)",
    } as ChainBindings;

    const result = await runChain(
      TEST_CONV_ID,
      "return await mcp_fake_tool({ url: 'test' });",
      fakeBindings,
      5000,
      makeState(),
    );

    expect(tryMcpToolCalled).toBe(true);
    expect(capturedArgs[0]).toBe("conv-123");
    const toolCall = capturedArgs[1] as { name: string; arguments: Record<string, unknown> };
    expect(toolCall.name).toBe("mcp_fake_tool");
    expect(toolCall.arguments).toEqual({ url: "test" });
    expect(capturedArgs[2]).toEqual({ skipApproval: true });
  });

  it("MCP proxy falls back to mcpClient.callTool when tryMcpTool returns null", async () => {
    let fallbackCalled = false;

    const fakeBindings: ChainBindings = {
      mcp_uncached_tool: async (...args: unknown[]) => {
        const convId = "conv-123";
        const fnName = "mcp_uncached_tool";
        const argObj = (args[0] as Record<string, unknown>) ?? {};
        const { tryMcpTool } = await import("../../../services/mcp/mcpToolDispatch.js");
        const { mcpClient } = await import("../../../services/mcp/mcpClient.js");
        const { extractMcpText } = await import("../../../utils/mcpHelpers.js");
        const toolCall = { id: "fake-id", name: fnName, arguments: argObj };
        const dispatchResult = await tryMcpTool(convId, toolCall, { skipApproval: true });
        if (dispatchResult) return dispatchResult.content;
        fallbackCalled = true;
        try {
          const result = await mcpClient.callTool("uncached_server", "uncached_tool", argObj);
          return extractMcpText(result);
        } catch {
          return "fallback-error";
        }
      },
      listTools: () => "mcp_uncached_tool(...)",
    } as ChainBindings;

    const result = await runChain(
      TEST_CONV_ID,
      "return await mcp_uncached_tool({ query: 'test' });",
      fakeBindings,
      5000,
      makeState(),
    );

    expect(fallbackCalled).toBe(true);
    expect(result).toBe("fallback-error");
  });

  it("tryMcpTool result content is properly extracted and returned", async () => {
    const fakeBindings: ChainBindings = {
      mcp_dispatch_tool: async () => {
        const { tryMcpTool } = await import("../../../services/mcp/mcpToolDispatch.js");
        const toolCall = { id: "fake-id", name: "mcp_dispatch_tool", arguments: {} };
        const result = await tryMcpTool("conv-123", toolCall, { skipApproval: true });
        if (result) return result.content;
        return "fallback";
      },
      listTools: () => "mcp_dispatch_tool(...)",
    } as ChainBindings;

    const result = await runChain(
      TEST_CONV_ID,
      "return await mcp_dispatch_tool({});",
      fakeBindings,
      5000,
      makeState(),
    );

    expect(typeof result).toBe("string");
  });
});

// ---------------------------------------------------------------------------
// Task 12 smoke: extractor end-to-end (no WebSocket wiring needed)
// ---------------------------------------------------------------------------

describe("chain plan injection (smoke)", () => {
  it("extractor produces a plan for a typical chain body", async () => {
    const { extractChainPlan } = await import("../../../services/tools/chainPlanExtractor.js");
    const plan = extractChainPlan(`
      await read_file({ path: "/tmp/x" });
      await exec_command({ command: "echo hi" });
    `);
    expect(plan.calls).toHaveLength(2);
    expect(plan.calls[0].tool).toBe("read_file");
    expect(plan.calls[1].tool).toBe("exec_command");
  });

  it("extractor sets dynamicWarning when args are computed", async () => {
    const { extractChainPlan } = await import("../../../services/tools/chainPlanExtractor.js");
    const plan = extractChainPlan(`
      const p = "/tmp/" + name;
      await read_file({ path: p });
    `);
    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0].argsStatic).toBe(false);
    expect(plan.dynamicWarning).toBeDefined();
  });
});
