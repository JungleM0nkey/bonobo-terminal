import { registerTool } from "../services/toolExecutor.js";
import { resolve, relative } from "path";
import { realpathSync } from "fs";
import { getErrorMessage } from "../utils/errorMessage.js";

registerTool(
  "read_file",
  async (args, context) => {
    const filePath = String(args.path ?? "");
    if (!filePath) {
      return "Error: no file path provided";
    }

    const maxLines = Number(args.max_lines) || 200;
    const fullPath = resolve(context.cwd, filePath);

    // Path traversal guard — follow symlinks and verify real path stays within CWD
    let realPath: string;
    try {
      realPath = realpathSync(fullPath);
    } catch {
      return `Error: file not found: ${fullPath}`;
    }
    const rel = relative(context.cwd, realPath);
    if (rel.startsWith("..") || rel.startsWith("/")) {
      return "Error: path must be within the working directory";
    }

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
