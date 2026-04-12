import { registerTool } from "../../services/tools/toolExecutor.js";
import { getSessionState } from "../../services/sessionState.js";
import { validatePath } from "../pathGuard.js";
import { findBinaryInPath } from "../../utils/findBinary.js";
import { str, num } from "../../utils/toolArgs.js";

registerTool("list_symbols", async (args, context) => {
  const session = getSessionState(context.convId);
  const targetPath = str(args, "path", session.cwd);
  const maxResults = num(args, "max_results", 100);

  // Path traversal guard
  const pathError = validatePath(session.cwd, targetPath);
  if (pathError) return pathError;

  // Check if ctags is available
  const ctagsBin = await findBinaryInPath(["ctags", "uctags", "exctags", "universal-ctags"]);
  if (!ctagsBin)
    return "Error: universal-ctags is not installed. Install with: sudo apt install universal-ctags";

  const ctagsArgs = [ctagsBin, "-R", "--output-format=json", "--fields=+neKSt"];

  // Kind filter
  if (args.kind && args.kind !== "all") {
    const kindMap: Record<string, string> = {
      function: "f",
      class: "c",
      method: "m",
      type: "t",
      variable: "v",
    };
    const k = kindMap[str(args, "kind")];
    if (k) ctagsArgs.push(`--kinds-all=${k}`);
  }

  if (args.language) ctagsArgs.push(`--languages=${args.language}`);
  ctagsArgs.push("-o", "-", targetPath);

  const proc = Bun.spawn(ctagsArgs, {
    cwd: session.cwd,
    stdout: "pipe",
    stderr: "pipe",
  });

  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;

  if (exitCode !== 0 && !stdout.trim()) {
    return `ctags error: ${stderr.trim()}`;
  }

  const symbols = stdout
    .trim()
    .split("\n")
    .filter((l) => l.startsWith("{"))
    .slice(0, maxResults)
    .map((l) => {
      try {
        const s = JSON.parse(l);
        return `${s.path}:${s.line} ${s.kind} ${s.name}${s.signature ?? ""}`;
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .join("\n");

  return symbols || "No symbols found.";
});

