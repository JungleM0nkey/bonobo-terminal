/**
 * write_files — batch multi-file write under a single approval.
 *
 * Designed to replace the "exec_command cat > file" heredoc pattern that
 * burned one approval and one streaming round per file in dump
 * `dump-2d41491b-1778534847965.json`. Phase E of
 * docs/roadmaps/2026-05-11-orchestrator-multi-step-finish-rate.md.
 *
 * Semantics:
 * - Best-effort: writes proceed even when an earlier entry fails.
 * - Per-file `validatePathForWrite` enforces cwd containment (matching
 *   write_file's defence-in-depth check).
 * - Caps: 20 files, total 2 MB of content. Anything over the caps fails
 *   the whole call BEFORE any write — partial-then-abort is worse UX
 *   than refuse-up-front when the model is mid-scaffold.
 */
import { registerTool } from "../../services/tools/toolExecutor.js";
import { resolve, dirname } from "path";
import { mkdirSync, realpathSync } from "fs";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { validatePathForWrite } from "../pathGuard.js";

/** Maximum number of files accepted in a single write_files call. */
export const WRITE_FILES_MAX_COUNT = 20;
/** Maximum cumulative content size across all files in a single call. */
export const WRITE_FILES_MAX_TOTAL_BYTES = 2 * 1024 * 1024;

interface FileEntry {
  path: string;
  content: string;
}

/** Result row per file. Returned as a single formatted string by the handler. */
export interface WriteFileResult {
  path: string;
  ok: boolean;
  bytes?: number;
  error?: string;
}

/** Normalise the `files` arg into a typed list, throwing on shape errors. */
function parseFilesArg(raw: unknown): FileEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error("Error: `files` must be an array of { path, content } entries");
  }
  const out: FileEntry[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") {
      throw new Error(`Error: files[${i}] must be an object with path + content`);
    }
    const e = entry as Record<string, unknown>;
    const path = typeof e.path === "string" ? e.path.trim() : "";
    const content = typeof e.content === "string" ? e.content : "";
    if (!path) throw new Error(`Error: files[${i}].path is required`);
    out.push({ path, content });
  }
  return out;
}

/** Format the per-file results into a single multi-line string. */
export function formatWriteFilesResult(rows: WriteFileResult[]): string {
  const lines = rows.map((r) => {
    if (r.ok) {
      return `[OK]  ${r.path}  (${r.bytes ?? 0} bytes)`;
    }
    return `[FAIL] ${r.path}  ${r.error ?? "unknown error"}`;
  });
  const okCount = rows.filter((r) => r.ok).length;
  lines.push(`---`);
  lines.push(`${okCount}/${rows.length} files written.`);
  return lines.join("\n");
}

registerTool("write_files", async (args, context) => {
  let files: FileEntry[];
  try {
    files = parseFilesArg(args.files);
  } catch (err) {
    return getErrorMessage(err);
  }

  if (files.length === 0) {
    return "Error: no files supplied; pass a non-empty `files` array";
  }
  if (files.length > WRITE_FILES_MAX_COUNT) {
    return `Error: ${files.length} files exceeds the ${WRITE_FILES_MAX_COUNT}-file cap; split the batch and call write_files again`;
  }

  const totalBytes = files.reduce((acc, f) => acc + Buffer.byteLength(f.content, "utf8"), 0);
  if (totalBytes > WRITE_FILES_MAX_TOTAL_BYTES) {
    const mb = (WRITE_FILES_MAX_TOTAL_BYTES / 1024 / 1024).toFixed(0);
    return `Error: total content size ${totalBytes} bytes exceeds the ${mb} MB cap; split the batch`;
  }

  const rows: WriteFileResult[] = [];
  for (const f of files) {
    const pathError = validatePathForWrite(context.cwd, f.path);
    if (pathError) {
      rows.push({ path: f.path, ok: false, error: pathError.replace(/^Error: /, "") });
      continue;
    }
    const fullPath = resolve(context.cwd, f.path);
    let realPath: string;
    try {
      realPath = realpathSync(fullPath);
    } catch {
      realPath = fullPath;
    }
    try {
      mkdirSync(dirname(realPath), { recursive: true });
      await Bun.write(realPath, f.content);
      rows.push({ path: f.path, ok: true, bytes: Buffer.byteLength(f.content, "utf8") });
    } catch (err) {
      rows.push({ path: f.path, ok: false, error: getErrorMessage(err) });
    }
  }

  return formatWriteFilesResult(rows);
});
