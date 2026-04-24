/**
 * Full-bundle sha256 over SKILL.md + every other regular file under skill.dir.
 * Detects rug-pull style attacks where a skill keeps description stable but
 * mutates body/scripts/references/assets. Spec §8.3.
 */

import { createHash } from "node:crypto";
import { readdir, readFile, lstat, realpath, stat, open } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { SKILL_BUNDLE_MAX_BYTES } from "./skillTypes.js";

type BundleEntry =
  | { kind: "file"; relPath: string; absPath: string; size: number }
  | { kind: "external-symlink"; relPath: string };

async function walkBundle(skillDir: string): Promise<{ absRoot: string; entries: BundleEntry[] }> {
  const absRoot = await realpath(resolve(skillDir));
  const entries: BundleEntry[] = [];

  async function walk(dir: string): Promise<void> {
    const direntries = await readdir(dir, { withFileTypes: true });
    for (const entry of direntries) {
      const abs = join(dir, entry.name);
      const rel = relative(absRoot, abs);
      if (rel === "SKILL.md") continue;

      const st = await lstat(abs);
      if (st.isDirectory()) {
        await walk(abs);
      } else if (st.isSymbolicLink()) {
        try {
          const resolved = await realpath(abs);
          if (resolved !== absRoot && !resolved.startsWith(absRoot + sep)) {
            entries.push({ kind: "external-symlink", relPath: rel });
            continue;
          }
          const tst = await stat(resolved);
          if (tst.isFile()) entries.push({ kind: "file", relPath: rel, absPath: resolved, size: tst.size });
        } catch {
          entries.push({ kind: "external-symlink", relPath: rel });
        }
      } else if (st.isFile()) {
        entries.push({ kind: "file", relPath: rel, absPath: abs, size: st.size });
      }
    }
  }

  await walk(absRoot);
  entries.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return { absRoot, entries };
}

/**
 * sha256 over (SKILL.md bytes) || for each sorted non-SKILL.md file: (NUL || relPath || NUL || bytes).
 * External/dangling symlinks contribute a zero-byte marker at their sorted position.
 * Throws if the total byte count exceeds SKILL_BUNDLE_MAX_BYTES.
 */
export async function computeBundleHash(skillDir: string): Promise<string> {
  const h = createHash("sha256");
  const skillMd = await readFile(join(skillDir, "SKILL.md"));
  h.update(skillMd);

  const { entries } = await walkBundle(skillDir);
  let totalBytes = skillMd.byteLength;
  for (const e of entries) {
    if (e.kind === "external-symlink") {
      h.update("\0");
      h.update(e.relPath);
      h.update("\0");
      // zero bytes — nothing to update
      continue;
    }
    totalBytes += e.size;
    if (totalBytes > SKILL_BUNDLE_MAX_BYTES) {
      throw new Error(
        `bundle exceeds SKILL_BUNDLE_MAX_BYTES (${SKILL_BUNDLE_MAX_BYTES} bytes); offending path: ${e.relPath}`,
      );
    }
    h.update("\0");
    h.update(e.relPath);
    h.update("\0");
    // Stream the file in chunks into the hasher
    const fh = await open(e.absPath, "r");
    try {
      const buf = Buffer.alloc(64 * 1024);
      while (true) {
        const { bytesRead } = await fh.read(buf, 0, buf.length, null);
        if (bytesRead === 0) break;
        h.update(buf.subarray(0, bytesRead));
      }
    } finally {
      await fh.close();
    }
  }
  return h.digest("hex");
}
