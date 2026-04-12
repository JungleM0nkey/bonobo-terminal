import { registerTool } from "../../services/tools/toolExecutor.js";
import { ptyManager } from "../../services/ptyManager.js";
import { LIMITS } from "../../config/limits.js";

registerTool(
  "read_terminal",
  async (args, context) => {
    const lines = Math.min(Number(args.lines) || 50, LIMITS.maxReadTerminalLines);

    const scrollback = ptyManager.getScrollback(context.convId, lines);

    if (!scrollback) {
      return "(no terminal output available — terminal session may not be active)";
    }

    return scrollback;
  }
);
