/**
 * Full-bundle sha256 over SKILL.md + every other regular file under skill.dir.
 * Detects rug-pull style attacks where a skill keeps description stable but
 * mutates body/scripts/references/assets. Spec §8.3.
 */

import { createHash } from "node:crypto";
import { readdir, readFile, lstat, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";

interface BundleFile {
  relPath: string;
  bytes: Buffer;
}

async function walkBundle(skillDir: string): Promise<BundleFile[]> {
  const absRoot = resolve(skillDir);
  const files: BundleFile[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      const rel = relative(absRoot, abs);
      if (rel === "SKILL.md") continue;

      const st = await lstat(abs);
      if (st.isDirectory()) {
        await walk(abs);
      } else if (st.isSymbolicLink()) {
        try {
          const resolved = await realpath(abs);
          if (!resolved.startsWith(absRoot + sep)) {
            files.push({ relPath: rel, bytes: Buffer.alloc(0) });
            continue;
          }
          const tst = await stat(resolved);
          if (tst.isFile()) files.push({ relPath: rel, bytes: await readFile(resolved) });
        } catch {
          files.push({ relPath: rel, bytes: Buffer.alloc(0) });
        }
      } else if (st.isFile()) {
        files.push({ relPath: rel, bytes: await readFile(abs) });
      }
    }
  }

  await walk(absRoot);
  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return files;
}

/**
 * sha256 over (SKILL.md bytes) || (NUL, relPath, NUL, bytes) for each sorted non-SKILL.md file.
 * Returns 64-char hex string.
 */
export async function computeBundleHash(skillDir: string): Promise<string> {
  const h = createHash("sha256");
  const skillMd = await readFile(join(skillDir, "SKILL.md"));
  h.update(skillMd);

  const files = await walkBundle(skillDir);
  for (const { relPath, bytes } of files) {
    h.update("\0");
    h.update(relPath);
    h.update("\0");
    h.update(bytes);
  }
  return h.digest("hex");
}
