import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { runCmd } from "../../../utils/systemVariant.js";

export interface SourceBuildInfo {
  commit: string;
  tag: string;
  date: string | null;
  path: string;
}

export const SOURCE_BUILD_DIR = join(
  process.env.SNAP_REAL_HOME ?? process.env.HOME ?? homedir(),
  "ik_llama.cpp",
);

export async function detectSourceBuild(): Promise<SourceBuildInfo | null> {
  const binaryPath = join(SOURCE_BUILD_DIR, "build/bin/llama-server");
  if (!existsSync(binaryPath)) return null;

  const describe = await runCmd(["git", "-C", SOURCE_BUILD_DIR, "describe", "--tags", "--always"]);
  if (!describe) return null;

  // Tag formats vary ("t0002-550-g93ae47e1" or bare "93ae47e1") — fall back
  // to short SHA for `commit` when describe gives a long form.
  const commitHash = await runCmd(["git", "-C", SOURCE_BUILD_DIR, "rev-parse", "--short=7", "HEAD"]);
  const dateStr = await runCmd(["git", "-C", SOURCE_BUILD_DIR, "log", "-1", "--format=%ci"]);

  return {
    commit: commitHash ?? describe,
    tag: describe,
    date: dateStr ?? null,
    path: binaryPath,
  };
}
