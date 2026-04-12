import { registerTool } from "../../services/tools/toolExecutor.js";
import { resolve } from "path";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { validatePath } from "../pathGuard.js";
import { LIMITS } from "../../config/limits.js";

registerTool(
  "read_file",
  async (args, context) => {
    const filePath = String(args.path ?? "");
    if (!filePath) {
      return "Error: no file path provided";
    }

    const maxLines = Math.min(Number(args.max_lines) || 200, LIMITS.maxReadFileLines);
    const fullPath = resolve(context.cwd, filePath);

    const pathError = validatePath(context.cwd, filePath);
    if (pathError) return pathError;

    // Resolve to real path for file operations
    const { realpathSync } = await import("fs");
    const realPath = realpathSync(fullPath);

    try {
      const file = Bun.file(realPath);
      const exists = await file.exists();

      if (!exists) {
        return `Error: file not found: ${fullPath}`;
      }

      const text = await file.text();
      const lines = text.split("\n");

      if (lines.length > maxLines) {
        return (
          lines.slice(0, maxLines).join("\n") +
          `\n\n... (truncated, ${lines.length - maxLines} more lines)`
        );
      }

      return text;
    } catch (err) {
      return `Error reading file: ${getErrorMessage(err)}`;
    }
  }
);
