import { registerTool } from "../../services/tools/toolExecutor.js";
import { getSessionState } from "../../services/sessionState.js";
import { validatePath } from "../pathGuard.js";
import { findBinaryInPath } from "../../utils/findBinary.js";
import { LIMITS } from "../../config/limits.js";
import { str, num } from "../../utils/toolArgs.js";

registerTool("find_files", async (args, context) => {
  const pattern = str(args, "pattern");
  if (!pattern) return "Error: pattern is required";

  const session = getSessionState(context.convId);
  const searchPath = str(args, "path", session.cwd);
  const maxResults = Math.min(num(args, "max_results", 50), LIMITS.maxFindResults);
  const maxDepth = num(args, "max_depth", 10);

  // Path traversal guard
  const pathError = validatePath(session.cwd, searchPath);
  if (pathError) return pathError;

  // Try fd/fdfind first, fall back to find
  const fdBin = await findBinaryInPath(["fd", "fdfind"]);

  if (fdBin) {
    return await runFd(fdBin, pattern, searchPath, args, maxResults, maxDepth);
  }
  return await runFind(pattern, searchPath, args, maxResults, maxDepth);
});

async function runFd(
  bin: string,
  pattern: string,
  searchPath: string,
  args: Record<string, unknown>,
  maxResults: number,
  maxDepth: number
): Promise<string> {
  const fdArgs = [bin, "--color=never"];

  if (args.glob_mode) fdArgs.push("--glob");
  if (args.extension) fdArgs.push("-e", str(args, "extension"));
  if (args.type) {
    const typeMap: Record<string, string> = {
      file: "f",
      directory: "d",
      symlink: "l",
    };
    fdArgs.push("-t", typeMap[str(args, "type")] ?? "f");
  }
  fdArgs.push("--max-depth", String(maxDepth));
  fdArgs.push(pattern, searchPath);

  const proc = Bun.spawn(fdArgs, { stdout: "pipe", stderr: "pipe" });

  const TIMEOUT_MS = 15_000;
  const readResult = Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => {
      proc.kill();
      reject(new Error("timeout"));
    }, TIMEOUT_MS)
  );

  let stdout: string, stderr: string, exitCode: number;
  try {
    [stdout, stderr, exitCode] = await Promise.race([readResult, timeout]);
  } catch { /* expected: search timeout */
    return "Search timed out after 15s. Try narrowing the search path or pattern.";
  }

  if (exitCode !== 0 && !stdout.trim()) return `fd error: ${stderr.trim()}`;
  return truncateResults(stdout, maxResults);
}

async function runFind(
  pattern: string,
  searchPath: string,
  args: Record<string, unknown>,
  maxResults: number,
  maxDepth: number
): Promise<string> {
  const findArgs = [
    "find",
    searchPath,
    "-maxdepth",
    String(maxDepth),
    // Ignore hidden dirs and node_modules
    "-not",
    "-path",
    "*/.*",
    "-not",
    "-path",
    "*/node_modules/*",
  ];

  const typeFilter = str(args, "type", "file");
  if (typeFilter === "file") findArgs.push("-type", "f");
  else if (typeFilter === "directory") findArgs.push("-type", "d");
  else if (typeFilter === "symlink") findArgs.push("-type", "l");

  if (args.extension) {
    findArgs.push("-name", `*.${args.extension}`);
  }

  // Pattern match
  if (args.glob_mode) {
    findArgs.push("-name", pattern);
  } else {
    findArgs.push("-regex", `.*${pattern}.*`);
  }

  const proc = Bun.spawn(findArgs, { stdout: "pipe", stderr: "pipe" });

  const TIMEOUT_MS = 15_000;
  const readResult = Promise.all([
    new Response(proc.stdout).text(),
    proc.exited,
  ]);
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => {
      proc.kill();
      reject(new Error("timeout"));
    }, TIMEOUT_MS)
  );

  let stdout: string, exitCode: number;
  try {
    [stdout, exitCode] = await Promise.race([readResult, timeout]);
  } catch { /* expected: search timeout */
    return "Search timed out after 15s. Try narrowing the search path or pattern.";
  }

  if (exitCode !== 0 && !stdout.trim()) return "No files found.";
  return truncateResults(stdout, maxResults);
}

function truncateResults(output: string, maxResults: number): string {
  const lines = output.trim().split("\n").filter(Boolean);
  if (lines.length === 0) return "No files found.";

  const truncated = lines.slice(0, maxResults);
  const suffix =
    lines.length > maxResults
      ? `\n... (${lines.length - maxResults} more results truncated)`
      : "";
  return truncated.join("\n") + suffix;
}
