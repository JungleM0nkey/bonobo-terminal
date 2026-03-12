import { registerTool } from "../services/toolExecutor.js";
import { getSessionState } from "../services/sessionState.js";
import { validatePath } from "./pathGuard.js";

registerTool("find_files", async (args, context) => {
  const pattern = String(args.pattern ?? "");
  if (!pattern) return "Error: pattern is required";

  const session = getSessionState(context.convId);
  const searchPath = String(args.path ?? session.cwd);
  const maxResults = Number(args.max_results ?? 50);
  const maxDepth = Number(args.max_depth ?? 10);

  // Path traversal guard
  const pathError = validatePath(session.cwd, searchPath);
  if (pathError) return pathError;

  // Try fd/fdfind first, fall back to find
  const fdBin = await findBinary(["fd", "fdfind"]);

  if (fdBin) {
    return await runFd(fdBin, pattern, searchPath, args, maxResults, maxDepth);
  }
  return await runFind(pattern, searchPath, args, maxResults, maxDepth);
});

async function findBinary(names: string[]): Promise<string | null> {
  for (const name of names) {
    const proc = Bun.spawn(["which", name], { stdout: "pipe", stderr: "pipe" });
    const path = (await new Response(proc.stdout).text()).trim();
    if ((await proc.exited) === 0 && path) return path;
  }
  return null;
}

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
  if (args.extension) fdArgs.push("-e", String(args.extension));
  if (args.type) {
    const typeMap: Record<string, string> = {
      file: "f",
      directory: "d",
      symlink: "l",
    };
    fdArgs.push("-t", typeMap[String(args.type)] ?? "f");
  }
  fdArgs.push("--max-depth", String(maxDepth));
  fdArgs.push(pattern, searchPath);

  const proc = Bun.spawn(fdArgs, { stdout: "pipe", stderr: "pipe" });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;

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

  const typeFilter = String(args.type ?? "file");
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
  const stdout = await new Response(proc.stdout).text();
  const exitCode = await proc.exited;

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
