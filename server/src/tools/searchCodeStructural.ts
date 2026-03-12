import { registerTool } from "../services/toolExecutor.js";
import { getSessionState } from "../services/sessionState.js";
import { validatePath } from "./pathGuard.js";

registerTool("search_code_structural", async (args, context) => {
  const pattern = String(args.pattern ?? "");
  const language = String(args.language ?? "");
  if (!pattern) return "Error: pattern is required";
  if (!language) return "Error: language is required";

  const session = getSessionState(context.convId);
  const searchPath = String(args.path ?? session.cwd);
  const maxResults = Number(args.max_results ?? 30);

  // Path traversal guard
  const pathError = validatePath(session.cwd, searchPath);
  if (pathError) return pathError;

  // ast-grep binary is "sg" on this system
  const sgBin = await findSgBinary();
  if (!sgBin) return "Error: ast-grep (sg) is not installed.";

  const sgArgs = [
    sgBin,
    "run",
    "--pattern",
    pattern,
    "--lang",
    language,
    "--json",
    searchPath,
  ];

  const proc = Bun.spawn(sgArgs, {
    cwd: session.cwd,
    stdout: "pipe",
    stderr: "pipe",
  });

  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;

  if (exitCode !== 0 && !stdout.trim()) {
    if (stderr.includes("No matching")) return "No matches found.";
    return `ast-grep error: ${stderr.trim()}`;
  }

  // Parse JSON output and format for LLM
  try {
    const matches = JSON.parse(stdout);
    if (!Array.isArray(matches) || matches.length === 0)
      return "No matches found.";

    const formatted = matches.slice(0, maxResults).map((m: any) => {
      const file = m.file ?? m.uri ?? "unknown";
      const line = m.range?.start?.line ?? m.line ?? "?";
      const text = m.text ?? m.matched ?? "";
      return `${file}:${line}: ${text.trim()}`;
    });

    const suffix =
      matches.length > maxResults
        ? `\n... (${matches.length - maxResults} more results truncated)`
        : "";
    return formatted.join("\n") + suffix;
  } catch {
    // If JSON parsing fails, return raw output truncated
    const lines = stdout.trim().split("\n");
    return lines.slice(0, maxResults).join("\n");
  }
});

async function findSgBinary(): Promise<string | null> {
  for (const name of ["sg", "ast-grep"]) {
    const proc = Bun.spawn(["which", name], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const path = (await new Response(proc.stdout).text()).trim();
    if ((await proc.exited) === 0 && path) return path;
  }
  return null;
}
