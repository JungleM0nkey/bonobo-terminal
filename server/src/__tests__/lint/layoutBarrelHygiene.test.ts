/**
 * Layout-barrel hygiene assertion.
 *
 * `src/components/layout/` is internal: the only public symbol is `AppLayout`,
 * exported via `components/layout/index.ts`. Outside callers must import from
 * the barrel (`components/layout` or `components/layout/index`) — never reach
 * into `components/layout/AppLayout`, `components/layout/right-panel/...`,
 * `components/layout/shell/...`, etc.
 *
 * Mirrors frontendAuthHygiene.test.ts. Fails loud at test time if a deep
 * import sneaks back in during refactors.
 */
import { describe, test, expect } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "../../../..");
const SRC_DIR = join(REPO_ROOT, "src");

interface FrontendFile {
  rel: string;
  content: string;
}

function frontendFiles(): FrontendFile[] {
  const glob = new Glob("**/*.{ts,tsx}");
  const out: FrontendFile[] = [];
  for (const rel of glob.scanSync({ cwd: SRC_DIR, absolute: false })) {
    if (rel.startsWith("dist/") || rel.startsWith("node_modules/")) continue;
    out.push({ rel, content: readFileSync(join(SRC_DIR, rel), "utf8") });
  }
  return out;
}

// Matches the import-path string out of `import ... from "<path>"` or
// `import("<path>")`. Captures the path; lazy match so we stop at the closer.
const IMPORT_PATH_RE = /(?:from|import)\s*\(?\s*["']([^"']+)["']\s*\)?/g;

// True if `importPath` reaches into a deep file under `components/layout/`.
// Permitted forms: ".../components/layout" or ".../components/layout/index"
// (with optional `.ts`/`.tsx`/`.js`/`.jsx` extension).
function isDeepLayoutImport(importPath: string): boolean {
  // Must mention components/layout/ at all.
  const idx = importPath.indexOf("components/layout/");
  if (idx === -1) return false;
  const tail = importPath.slice(idx + "components/layout/".length);
  // Bare-barrel `components/layout` (no trailing slash) wouldn't reach here.
  // Allow `index` and `index.{ts,tsx,js,jsx}` only.
  return !/^index(?:\.[a-z]+)?$/.test(tail);
}

describe("layout-barrel hygiene", () => {
  const files = frontendFiles();

  test("frontend files were discovered (sanity)", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  test("no deep imports into components/layout/ from outside the package", () => {
    const offenders: { rel: string; path: string }[] = [];
    for (const f of files) {
      // Files inside the layout package use relative imports between siblings;
      // they don't trip the absolute-path heuristic, so no special-case needed.
      // Skip them anyway for clarity.
      if (f.rel.startsWith("components/layout/")) continue;

      for (const m of f.content.matchAll(IMPORT_PATH_RE)) {
        const path = m[1];
        if (isDeepLayoutImport(path)) {
          offenders.push({ rel: f.rel, path });
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
