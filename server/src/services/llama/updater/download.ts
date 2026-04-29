import { runCmd } from "../../../utils/systemVariant.js";

/** Throws when free bytes on baseDir's filesystem fall below assetSize * 2.5. */
export async function checkDiskSpace(baseDir: string, assetSize: number): Promise<void> {
  const required = Math.ceil(assetSize * 2.5);
  const dfOut = await runCmd(["df", "--output=avail", "-B1", baseDir]);
  if (!dfOut) return;
  const lines = dfOut.trim().split("\n");
  const avail = parseInt(lines[lines.length - 1].trim(), 10);
  if (Number.isFinite(avail) && avail < required) {
    throw new Error(
      `Insufficient disk space: need ${(required / 1e9).toFixed(1)} GB, ` +
      `have ${(avail / 1e9).toFixed(1)} GB`,
    );
  }
}

export async function chmodBinaries(dir: string): Promise<void> {
  await runCmd(["find", dir, "-type", "f", "-exec", "chmod", "755", "{}", "+"]);
}
