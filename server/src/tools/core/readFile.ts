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
      const totalBytes = text.length;
      const totalLines = lines.length;

      if (totalLines > maxLines) {
        // Phase D3 (2026-05-13): explicit truncation trailer so the model
        // knows exactly how much remains and how to fetch it without
        // re-paginating in fresh sed batches.
        const shown = lines.slice(0, maxLines).join("\n");
        const shownBytes = shown.length;
        const continueRange = `sed -n '${maxLines + 1},${totalLines}p'`;
        return (
          shown +
          `\n\n[read truncated: ${shownBytes} bytes / ${maxLines} of ${totalLines} lines shown. Use ${continueRange} to continue.]`
        );
      }

      // Phase D3: end-of-file sentinel kills the "did I get the whole thing?"
      // uncertainty that drives sed-paging loops.
      return `${text}\n[read complete: ${totalBytes} bytes / ${totalLines} lines, end of file]`;
    } catch (err) {
      return `Error reading file: ${getErrorMessage(err)}`;
    }
  }
);
