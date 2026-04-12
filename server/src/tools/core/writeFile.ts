import { registerTool } from "../../services/tools/toolExecutor.js";
import { resolve, dirname } from "path";
import { mkdirSync } from "fs";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { validatePathForWrite } from "../pathGuard.js";

registerTool(
  "write_file",
  async (args, context) => {
    const filePath = String(args.path ?? "");
    const content = String(args.content ?? "");

    if (!filePath) {
      return "Error: no file path provided";
    }

    const fullPath = resolve(context.cwd, filePath);

    const pathError = validatePathForWrite(context.cwd, filePath);
    if (pathError) return pathError;

    // Resolve realPath for the actual write destination
    let realPath: string;
    try {
      const { realpathSync } = await import("fs");
      realPath = realpathSync(fullPath);
    } catch {
      realPath = fullPath;
    }

    try {
      // Ensure parent directory exists
      mkdirSync(dirname(realPath), { recursive: true });

      await Bun.write(realPath, content);

      return `File written: ${realPath} (${content.length} bytes)`;
    } catch (err) {
      return `Error writing file: ${getErrorMessage(err)}`;
    }
  }
);
