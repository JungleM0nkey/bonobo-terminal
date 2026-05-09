/**
 * WS approval emission hygiene assertion.
 *
 * Ensures every typed approval WS message flows through
 * `server/src/ws/approvalEmitter.ts`'s `sendApprovalMessage` /
 * `broadcastApprovalMessage` helpers (parameterised by `ApprovalServerMessage`
 * from `@bonobo/shared-schemas`). Mirrors `chatSseHygiene.test.ts`.
 *
 * Pattern flagged: any `ws.send(JSON.stringify(` in `server/src/ws/**`
 * EXCEPT in `approvalEmitter.ts` itself.
 */
import { describe, test, expect } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "../../../..");
const WS_DIR = join(REPO_ROOT, "server/src/ws");

const WS_EMIT_ALLOWLIST = new Set<string>([
  "approvalEmitter.ts",
]);

interface WsFile {
  rel: string;
  content: string;
}

function wsFiles(): WsFile[] {
  const glob = new Glob("**/*.ts");
  const out: WsFile[] = [];
  for (const rel of glob.scanSync({ cwd: WS_DIR, absolute: false })) {
    if (rel.startsWith("__tests__/")) continue;
    out.push({ rel, content: readFileSync(join(WS_DIR, rel), "utf8") });
  }
  return out;
}

/** Strip line/block comments + string literals so the regex doesn't fire on docs. */
function stripStringsAndComments(src: string): string {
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
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      while (i < n) {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === quote) { i++; break; }
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

describe("WS approval emission hygiene", () => {
  const files = wsFiles();

  test("ws files were discovered (sanity)", () => {
    expect(files.length).toBeGreaterThan(1);
  });

  test("no inline ws.send(JSON.stringify(...)) outside approvalEmitter.ts", () => {
    const pattern = /\.send\s*\(\s*JSON\.stringify\s*\(/;
    const offenders = files
      .filter(f => !WS_EMIT_ALLOWLIST.has(f.rel))
      .filter(f => pattern.test(stripStringsAndComments(f.content)))
      .map(f => f.rel);
    expect(offenders).toEqual([]);
  });

  test("approvalEmitter allowlist entries actually exist (no rot)", () => {
    const present = new Set(files.map(f => f.rel));
    const missing = [...WS_EMIT_ALLOWLIST].filter(rel => !present.has(rel));
    expect(missing).toEqual([]);
  });
});
