import { registerTool } from "../../services/tools/toolExecutor.js";
import { ptyManager } from "../../services/ptyManager.js";
import { LIMITS } from "../../config/limits.js";
import { stripAnsi } from "../../utils/osc633.js";

registerTool(
  "read_terminal",
  async (args, context) => {
    const limit = Math.min(Number(args.lines) || 50, LIMITS.maxReadTerminalLines);

    const blocks = ptyManager.getBlocks(context.convId, { limit });

    if (blocks.length === 0) {
      // Fall back to raw scrollback for sessions that haven't accumulated
      // OSC 633 frames yet (e.g. older sessions, or shells without integration).
      const fallback = ptyManager.getScrollback(context.convId, limit);
      if (!fallback) {
        return "(no terminal output available — terminal session may not be active)";
      }
      return fallback;
    }

    const lines: string[] = [];
    for (const b of blocks) {
      const header =
        b.kind === "tool"
          ? `[${b.toolName ?? "tool"}] $ ${b.command ?? ""}`
          : b.kind === "approval"
            ? `[approval ${b.approvalState ?? "?"}] ${b.toolName ?? ""}: ${b.command ?? ""}`
            : `$ ${b.command ?? ""}`;
      const exit = b.exitCode === undefined ? "" : ` (exit ${b.exitCode})`;
      const cwd = b.cwd ? ` cwd=${b.cwd}` : "";
      const output = stripAnsi(b.output).trim();
      lines.push(`${header}${exit}${cwd}`);
      if (output) lines.push(output);
      lines.push("---");
    }
    return lines.join("\n");
  }
);
