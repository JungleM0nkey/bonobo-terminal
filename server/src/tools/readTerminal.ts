import { registerTool } from "../services/toolExecutor.js";
import { ptyManager } from "../services/ptyManager.js";

registerTool(
  "read_terminal",
  async (args, context) => {
    const lines = Math.min(Number(args.lines) || 50, 500);

    const scrollback = ptyManager.getScrollback(context.convId, lines);

    if (!scrollback) {
      return "(no terminal output available — terminal session may not be active)";
    }

    return scrollback;
  }
);
