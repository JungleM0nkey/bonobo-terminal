import { registerTool } from "../../services/tools/toolExecutor.js";
import { resolve, dirname, extname } from "path";
import { mkdirSync } from "fs";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { validatePathForWrite } from "../pathGuard.js";

/**
 * Extensions where a top-level `[{` is legitimate. Everything else is
 * code/text where leading `[{` is the Python-dict-shaped corruption
 * pattern emitted by confused coders (Qwen3-Coder-480B etc.) when they
 * mash `write_files`-shaped args into `write_file`'s `content` field.
 */
const STRUCTURED_CONTENT_EXTENSIONS = new Set([
  ".json", ".jsonc", ".jsonl", ".ipynb", ".geojson", ".webmanifest", ".har",
]);

/**
 * Heuristic guard: returns a corrective tool-result message when the
 * model has clearly passed a write_files-shaped array into write_file's
 * `content` field. Narrow on purpose — only fires on `[{` after trimming
 * leading whitespace, never on `{` alone (legitimate IIFE / module
 * patterns). False-positive cost is a single retry round; false-negative
 * cost is a silently corrupted source file.
 */
function detectStructuredGarbage(path: string, content: string): string | null {
  const trimmed = content.trimStart();
  if (!trimmed.startsWith("[{")) return null;
  const ext = extname(path).toLowerCase();
  if (STRUCTURED_CONTENT_EXTENSIONS.has(ext)) return null;
  return (
    `Error: write_file's 'content' argument starts with '[{', which is the shape of write_files, ` +
    `not the raw text of a single file. You appear to be confusing write_file (single file, content is a string of file text) ` +
    `with write_files (multiple files, takes a 'files' array of {path, content} objects). ` +
    `If you meant to write ONE file, retry write_file with 'content' set to the literal source code (no JSON wrapping). ` +
    `If you meant to write MULTIPLE files, call write_files instead.`
  );
}

registerTool(
  "write_file",
  async (args, context) => {
    const filePath = String(args.path ?? "");
    const content = String(args.content ?? "");

    if (!filePath) {
      return "Error: no file path provided";
    }

    const garbageError = detectStructuredGarbage(filePath, content);
    if (garbageError) return garbageError;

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
