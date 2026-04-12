import { registerTool } from "../../services/tools/toolExecutor.js";
import { getSessionState } from "../../services/sessionState.js";
import { validatePath } from "../pathGuard.js";
import { LIMITS } from "../../config/limits.js";
import { str, num } from "../../utils/toolArgs.js";

registerTool("search_code", async (args, context) => {
  const pattern = str(args, "pattern");
  if (!pattern) return "Error: pattern is required";

  const session = getSessionState(context.convId);
  const searchPath = str(args, "path", session.cwd);

  // Path traversal guard
  const pathError = validatePath(session.cwd, searchPath);
  if (pathError) return pathError;

  const mode = str(args, "mode", "files");
  const maxResults = Math.min(num(args, "max_results", 50), LIMITS.maxSearchResults);

  const rgArgs = ["rg", "--no-config", "--color=never", "-n"];

  if (mode === "files") rgArgs.push("-l");
  else if (mode === "count") rgArgs.push("-c");
  else rgArgs.push("-C", str(args, "context_lines", "2"));

  if (args.file_type) rgArgs.push("--type", str(args, "file_type"));
  if (args.glob) rgArgs.push("--glob", str(args, "glob"));
  if (args.case_insensitive) rgArgs.push("-i");
  if (args.word_match) rgArgs.push("-w");
  if (args.fixed_string) rgArgs.push("-F");
  if (args.multiline) rgArgs.push("-U", "--multiline-dotall");

  // Safety limits
  rgArgs.push("--max-filesize", "1M");
  rgArgs.push("-m", "10");

  rgArgs.push("--", pattern, searchPath);

  const proc = Bun.spawn(rgArgs, {
    cwd: session.cwd,
    stdout: "pipe",
    stderr: "pipe",
  });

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
  } catch {
    return "Search timed out after 15s. Try narrowing the search path or pattern.";
  }

  if (exitCode === 1) return "No matches found.";
  if (exitCode !== 0) return `ripgrep error: ${stderr.trim()}`;

  const lines = stdout.trim().split("\n");
  const truncated = lines.slice(0, maxResults);
  const suffix =
    lines.length > maxResults
      ? `\n... (${lines.length - maxResults} more results truncated)`
      : "";

  return truncated.join("\n") + suffix;
});
