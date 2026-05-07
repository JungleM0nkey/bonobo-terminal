import { describe, it, expect } from "bun:test";
import { buildTerminalContextSection } from "../../services/contextBuilders.js";
import type { TerminalBlock } from "../../services/ptyManager.js";

function shellBlock(command: string, output: string, exitCode = 0): TerminalBlock {
  return {
    id: `s-${command}`,
    kind: "shell",
    command,
    output,
    exitCode,
    startedAt: 0,
  };
}

function toolBlock(toolName: string, command: string, output: string, exitCode = 0): TerminalBlock {
  return {
    id: `t-${command}`,
    kind: "tool",
    toolName,
    command,
    output,
    exitCode,
    startedAt: 0,
  };
}

describe("buildTerminalContextSection (block-based)", () => {
  it("returns undefined for empty/missing input", () => {
    expect(buildTerminalContextSection(undefined)).toBeUndefined();
    expect(buildTerminalContextSection([])).toBeUndefined();
  });

  it("returns undefined when only approval blocks are present", () => {
    const blocks: TerminalBlock[] = [
      {
        id: "a-1",
        kind: "approval",
        toolName: "exec_command",
        command: "rm -rf /",
        output: "",
        approvalState: "denied",
        startedAt: 0,
      },
    ];
    expect(buildTerminalContextSection(blocks)).toBeUndefined();
  });

  it("formats a shell block with command, exit, cwd, output", () => {
    const out = buildTerminalContextSection([
      { ...shellBlock("git status", "On branch main\nclean."), cwd: "/repo" },
    ]);
    expect(out).toContain("$ git status");
    expect(out).toContain("(exit 0)");
    expect(out).toContain("cwd=/repo");
    expect(out).toContain("On branch main");
  });

  it("tags tool blocks with their toolName", () => {
    const out = buildTerminalContextSection([
      toolBlock("exec_command", "ls", "a\nb"),
    ]);
    expect(out).toContain("[exec_command]");
    expect(out).toContain("$ ls");
  });

  it("strips ANSI escape codes from output", () => {
    const blocks = [shellBlock("echo", "\x1b[31mred\x1b[0m text")];
    const out = buildTerminalContextSection(blocks);
    expect(out).toContain("red text");
    expect(out).not.toContain("\x1b[31m");
    expect(out).not.toContain("\x1b[0m");
  });

  it("strips OSC sequences too (not just CSI)", () => {
    const blocks = [shellBlock("x", "before\x1b]633;A\x07after")];
    const out = buildTerminalContextSection(blocks);
    expect(out).toContain("beforeafter");
    expect(out).not.toContain("\x1b]633");
  });

  it("truncates per-block output (head + tail) when very long", () => {
    const longOutput = "head" + "x".repeat(2000) + "tail";
    const out = buildTerminalContextSection([shellBlock("yes", longOutput)]);
    expect(out).toContain("head");
    expect(out).toContain("tail");
    expect(out).toContain("[truncated]");
    expect(out!.length).toBeLessThanOrEqual(1750);
  });

  it("caps total output at 1750 chars across many blocks", () => {
    const blocks: TerminalBlock[] = [];
    for (let i = 0; i < 20; i++) {
      blocks.push(shellBlock(`cmd-${i}`, "x".repeat(200)));
    }
    const out = buildTerminalContextSection(blocks);
    expect(out!.length).toBeLessThanOrEqual(1750);
  });

  it("preserves block ordering (oldest → newest as passed)", () => {
    const out = buildTerminalContextSection([
      shellBlock("first", "1"),
      shellBlock("second", "2"),
      shellBlock("third", "3"),
    ]);
    const idxFirst = out!.indexOf("first");
    const idxSecond = out!.indexOf("second");
    const idxThird = out!.indexOf("third");
    expect(idxFirst).toBeLessThan(idxSecond);
    expect(idxSecond).toBeLessThan(idxThird);
  });

  it("omits exit code when undefined", () => {
    const block = shellBlock("running", "...");
    block.exitCode = undefined;
    const out = buildTerminalContextSection([block]);
    expect(out).toContain("$ running");
    expect(out).not.toContain("(exit");
  });
});
