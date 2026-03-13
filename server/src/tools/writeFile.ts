import { registerTool } from "../services/toolExecutor.js";
import { resolve, relative, dirname } from "path";
import { mkdirSync, realpathSync } from "fs";
import { getErrorMessage } from "../utils/errorMessage.js";

registerTool(
  "write_file",
  async (args, context) => {
    const filePath = String(args.path ?? "");
    const content = String(args.content ?? "");

    if (!filePath) {
      return "Error: no file path provided";
    }

    const fullPath = resolve(context.cwd, filePath);

    // Path traversal guard — follow symlinks and verify real path stays within CWD
    // For new files, resolve the parent directory to catch symlinked parents
    let realPath: string;
    try {
      realPath = realpathSync(fullPath);
    } catch {
      // File may not exist yet — resolve the parent directory instead
      try {
        const realParent = realpathSync(dirname(fullPath));
        realPath = resolve(realParent, fullPath.split("/").pop()!);
      } catch {
        // Parent doesn't exist either; will be created by mkdirSync below
        realPath = fullPath;
      }
    }
    const rel = relative(context.cwd, realPath);
    if (rel.startsWith("..") || rel.startsWith("/")) {
      return "Error: path must be within the working directory";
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
