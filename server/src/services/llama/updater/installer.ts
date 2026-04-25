import { mkdirSync, renameSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { findBinaryInDir } from "../../../utils/findBinary.js";
import { runCmd } from "../../../utils/systemVariant.js";
import { chmodBinaries } from "./download.js";

/** Find llama-server binary in a build directory, searching up to 3 levels deep. */
export function findLlamaServerBinary(buildDir: string): string | null {
  return findBinaryInDir(buildDir, "llama-server", 3);
}

/**
 * Verify ZIP integrity, extract to a tmp dir, locate + chmod + ELF-check the
 * llama-server binary, then atomically rename the tmp dir to its final name.
 *
 * Returns paths relative to baseDir (`buildDir`) and to the build directory
 * (`binaryRelPath`, e.g. "build/bin/llama-server").
 *
 * `zipPath` is removed on any failure; the caller still removes it on success.
 */
export async function extractAndVerifyZip(
  baseDir: string,
  zipPath: string,
  versionDir: string,
): Promise<{ buildDir: string; binaryRelPath: string }> {
  // unzip -t prints "No errors detected" on success — which contains the
  // word "error" — so check the exit code, not stderr text.
  const unzipTestProc = Bun.spawn(["unzip", "-t", zipPath], { stdout: "ignore", stderr: "pipe" });
  const unzipStderr = await new Response(unzipTestProc.stderr).text();
  const unzipTestExit = await unzipTestProc.exited;
  if (unzipTestExit !== 0) {
    rmSync(zipPath, { force: true });
    throw new Error(`ZIP integrity check failed (exit ${unzipTestExit}): ${unzipStderr.trim()}`);
  }

  const tmpDir = join(baseDir, `${versionDir}.tmp`);
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });

  const unzipProc = Bun.spawn(["unzip", "-o", zipPath, "-d", tmpDir], { stdout: "pipe", stderr: "pipe" });
  await unzipProc.exited;
  if (unzipProc.exitCode !== 0) {
    rmSync(tmpDir, { recursive: true, force: true });
    rmSync(zipPath, { force: true });
    throw new Error("Extraction failed");
  }

  const binaryPath = findLlamaServerBinary(tmpDir);
  if (!binaryPath) {
    rmSync(tmpDir, { recursive: true, force: true });
    rmSync(zipPath, { force: true });
    throw new Error("llama-server binary not found in extracted archive");
  }
  const binaryRelPath = relative(tmpDir, binaryPath);

  await chmodBinaries(tmpDir);

  const fileCheck = await runCmd(["file", binaryPath]);
  if (!fileCheck?.includes("ELF")) {
    rmSync(tmpDir, { recursive: true, force: true });
    rmSync(zipPath, { force: true });
    throw new Error("llama-server is not a valid ELF binary");
  }

  const finalDir = join(baseDir, versionDir);
  rmSync(finalDir, { recursive: true, force: true });
  renameSync(tmpDir, finalDir);

  return { buildDir: versionDir, binaryRelPath };
}
