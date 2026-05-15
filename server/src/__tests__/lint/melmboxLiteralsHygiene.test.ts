/**
 * melmbox-literals hygiene assertion.
 *
 * After Phase F, only a handful of TypeScript files legitimately reference
 * the legacy `MELMBOX_HOST` / `RAIDBOX_HOST` constants, the `"melmbox"`
 * string literal, or the `192.168.30.50` IP. New consumers should go through
 * the capabilities runtime (host store + resolver). This guard fails loud
 * at test time whenever a non-allowlisted source file picks up one of those
 * literals — the same precedent as frontendAuthHygiene + chatSseHygiene.
 *
 * Scope: server/src/**\/*.ts excluding the __tests__ tree (tests are allowed
 * to assert directly against the constants). Comments are stripped before
 * scanning so doc references like `// "Host melmbox 192.168.30.50"` are
 * ignored.
 *
 * Allowlist:
 *   - config/networkRegistry.ts   — owns the constants.
 *   - config/mcpServersStore.ts   — Phase-F resolver-fallback _vars key.
 *   - benchmarks/research-benchmark.ts — operator-run perf script.
 *   - benchmarks/lfm-benchmark.ts      — operator-run perf script.
 *   - bootstrap/migrateNetworkHosts.ts — reads the legacy fixture by name.
 *
 * Removing entries from the allowlist is the cleanup signal as Phase G
 * migrations land; shrink, never grow.
 */
import { describe, test, expect } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "../../..");
const SRC_DIR = join(REPO_ROOT, "src");

const ALLOWLIST = new Set<string>([
  "config/networkRegistry.ts",
  "config/mcpServersStore.ts",
  "benchmarks/research-benchmark.ts",
  "benchmarks/lfm-benchmark.ts",
  "bootstrap/migrateNetworkHosts.ts",
]);

interface SourceFile {
  rel: string;
  content: string;
}

/** Strip line + block comments only (not string literals — we want to
 *  detect string literal hits like `"melmbox"`). */
function stripCommentsOnly(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    // Skip the body of strings/templates so doc-strings inside template
    // literals don't false-positive — but DO preserve the literal text we
    // care about. The grep below is whole-token, so a string like
    // "192.168.30.50" inside a const still trips it; this preserves that.
    out += ch;
    i++;
  }
  return out;
}

function sourceFiles(): SourceFile[] {
  const glob = new Glob("**/*.ts");
  const out: SourceFile[] = [];
  for (const rel of glob.scanSync({ cwd: SRC_DIR, absolute: false })) {
    if (rel.startsWith("__tests__/")) continue;
    if (rel.endsWith(".d.ts")) continue;
    out.push({ rel, content: readFileSync(join(SRC_DIR, rel), "utf8") });
  }
  return out;
}

// Three patterns — each tests against the same allowlist. Splitting them
// keeps the diagnostic specific so a single regression report tells you
// exactly which literal slipped through.
const PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: "MELMBOX_HOST identifier", regex: /\bMELMBOX_HOST\b/ },
  { name: "RAIDBOX_HOST identifier", regex: /\bRAIDBOX_HOST\b/ },
  { name: '"melmbox" string literal', regex: /["'`]melmbox["'`]/ },
  { name: "192.168.30.50 IP literal", regex: /\b192\.168\.30\.50\b/ },
];

describe("melmbox-literals hygiene", () => {
  const files = sourceFiles();

  for (const { name, regex } of PATTERNS) {
    test(`no non-allowlisted source touches ${name}`, () => {
      const offenders: string[] = [];
      for (const f of files) {
        if (ALLOWLIST.has(f.rel)) continue;
        if (regex.test(stripCommentsOnly(f.content))) {
          offenders.push(f.rel);
        }
      }
      if (offenders.length > 0) {
        const msg =
          `${offenders.length} file(s) reference ${name} ` +
          `outside the Phase-F/G allowlist:\n  - ${offenders.join("\n  - ")}\n\n` +
          `Either route through the capabilities host store (preferred), ` +
          `or extend ALLOWLIST in this test if the new reference is ` +
          `intentional (e.g. a new constant owner).`;
        expect(offenders, msg).toEqual([]);
      } else {
        expect(offenders).toEqual([]);
      }
    });
  }
});
