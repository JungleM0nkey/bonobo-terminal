import { registerTool } from "../services/toolExecutor.js";
import { getSessionState } from "../services/sessionState.js";
import { validatePath } from "./pathGuard.js";

registerTool("list_symbols", async (args, context) => {
  const session = getSessionState(context.convId);
  const targetPath = String(args.path ?? session.cwd);
  const maxResults = Number(args.max_results ?? 100);

  // Path traversal guard
  const pathError = validatePath(session.cwd, targetPath);
  if (pathError) return pathError;

  // Check if ctags is available
  const ctagsBin = await findCtags();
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
    const k = kindMap[String(args.kind)];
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

async function findCtags(): Promise<string | null> {
  for (const name of ["ctags", "uctags", "exctags", "universal-ctags"]) {
    const proc = Bun.spawn(["which", name], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const path = (await new Response(proc.stdout).text()).trim();
    if ((await proc.exited) === 0 && path) return path;
  }
  return null;
}
