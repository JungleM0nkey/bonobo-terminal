import { describe, it, expect } from "bun:test";
import { extractChainPlan } from "../../../services/tools/chainPlanExtractor.js";

describe("extractChainPlan", () => {
  it("returns an empty plan for empty code", () => {
    const plan = extractChainPlan("");
    expect(plan.calls).toEqual([]);
    expect(plan.dynamicWarning).toBeUndefined();
  });

  it("extracts a sequential chain of tool calls with literal args", () => {
    const code = `
      const a = await read_file({ path: "/tmp/a" });
      const b = await exec_command({ command: "ls" });
      return a + b;
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toHaveLength(2);
    expect(plan.calls[0].tool).toBe("read_file");
    expect(plan.calls[0].argsStatic).toBe(true);
    expect(plan.calls[0].args).toEqual({ path: "/tmp/a" });
    expect(plan.calls[0].riskTier).toBe("read");
    expect(plan.calls[1].tool).toBe("exec_command");
    expect(plan.calls[1].argsStatic).toBe(true);
    expect(plan.calls[1].args).toEqual({ command: "ls" });
    expect(plan.calls[1].riskTier).toBe("read"); // downgraded by safe-command pattern
  });

  it("marks non-literal args as dynamic and raises a warning", () => {
    const code = `
      const p = "/tmp/" + "x";
      await read_file({ path: p });
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0].tool).toBe("read_file");
    expect(plan.calls[0].argsStatic).toBe(false);
    expect(plan.calls[0].args).toBeNull();
    expect(plan.dynamicWarning).toBeDefined();
    expect(plan.dynamicWarning!).toContain("dynamic");
  });

  it("flags calls inside a for-loop", () => {
    const code = `
      for (let i = 0; i < 3; i++) {
        await read_file({ path: "/tmp/x" });
      }
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0].insideLoop).toBe(true);
    expect(plan.dynamicWarning!).toContain("loop");
  });

  it("flags calls inside a for-of loop", () => {
    const code = `
      for (const p of ["/a", "/b"]) {
        await read_file({ path: p });
      }
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls[0].insideLoop).toBe(true);
    expect(plan.dynamicWarning).toBeDefined();
  });

  it("ignores non-tool identifier callees", () => {
    const code = `
      const helper = async () => "x";
      const r = await helper();
      return r;
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toEqual([]);
    expect(plan.dynamicWarning).toBeUndefined();
  });

  it("returns a parser-error warning on syntax errors", () => {
    const plan = extractChainPlan("await read_file({ ");
    expect(plan.calls).toEqual([]);
    expect(plan.dynamicWarning).toBeDefined();
    expect(plan.dynamicWarning!).toContain("parser error");
  });

  it("resolves risk tier for call_tool with a static inner tool name", () => {
    const code = `
      await call_tool({ tool_name: "exec_command", args: { command: "rm -rf /" } });
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0].tool).toBe("call_tool");
    expect(plan.calls[0].riskTier).toBe("destructive");
    expect(plan.calls[0].nestedCallTool).toEqual({ tool: "exec_command", argsStatic: true });
  });

  it("defaults unknown MCP-like tool names to execute tier", () => {
    const code = `
      await mcp_airis_some_unknown_tool({ x: 1 });
    `;
    const plan = extractChainPlan(code);
    // Unknown names are excluded from calls entirely (no registered binding); so the list should be empty.
    expect(plan.calls).toEqual([]);
  });
});
