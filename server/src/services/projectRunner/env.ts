import type { RunConfig } from "./runnerStore.js";

export const CHILD_ENV_ALLOWLIST = Object.freeze([
  "PATH", "LANG", "LC_ALL", "TERM", "TZ", "HOME", "SHELL", "USER",
]) as readonly string[];

export function buildChildEnv(
  config: Pick<RunConfig, "env">,
  port: number,
  source: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of CHILD_ENV_ALLOWLIST) {
    const v = source[key];
    if (typeof v === "string") out[key] = v;
  }
  out.PORT = String(port);
  out.FORCE_COLOR = "1";
  // caller-provided overrides last
  for (const [k, v] of Object.entries(config.env ?? {})) out[k] = v;
  return out;
}
