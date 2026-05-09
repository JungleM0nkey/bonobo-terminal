/**
 * SSE emission hygiene assertion.
 *
 * Ensures every typed chat SSE event flows through `services/chat/sseEmitter.ts`'s
 * `emitChatEvent()` helper (which is parameterised by `ChatSseEvent` from
 * `@bonobo/shared-schemas`). This is what makes "adding a new SSE event variant
 * fails the build until both workspaces handle it" actually true — without this
 * lint, a new `await writeSSE(JSON.stringify({ type: "..." }))` site would
 * silently bypass the discriminated union.
 *
 * Pattern flagged: any `writeSSE(JSON.stringify(` in `server/src/services/chat/**`
 * EXCEPT in `sseEmitter.ts` itself (the canonical owner) and bare-string sentinels
 * like `writeSSE("[DONE]")`.
 */
import { describe, test, expect } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "../../../..");
const CHAT_DIR = join(REPO_ROOT, "server/src/services/chat");

// Files allowed to emit raw `writeSSE(JSON.stringify(...))` — only the helper itself.
const SSE_EMIT_ALLOWLIST = new Set<string>([
  "sseEmitter.ts",
]);

interface ChatFile {
  rel: string;
  content: string;
}

function chatFiles(): ChatFile[] {
  const glob = new Glob("**/*.ts");
  const out: ChatFile[] = [];
  for (const rel of glob.scanSync({ cwd: CHAT_DIR, absolute: false })) {
    if (rel.startsWith("__tests__/")) continue;
    out.push({ rel, content: readFileSync(join(CHAT_DIR, rel), "utf8") });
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

describe("chat SSE emission hygiene", () => {
  const files = chatFiles();

  test("chat files were discovered (sanity)", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  test("no inline writeSSE(JSON.stringify(...)) outside sseEmitter.ts", () => {
    // Match `writeSSE(JSON.stringify(` and `params.writeSSE(JSON.stringify(` etc.
    const pattern = /writeSSE\s*\(\s*JSON\.stringify\s*\(/;
    const offenders = files
      .filter(f => !SSE_EMIT_ALLOWLIST.has(f.rel))
      .filter(f => pattern.test(stripStringsAndComments(f.content)))
      .map(f => f.rel);
    expect(offenders).toEqual([]);
  });

  test("sseEmitter allowlist entries actually exist (no rot)", () => {
    const present = new Set(files.map(f => f.rel));
    const missing = [...SSE_EMIT_ALLOWLIST].filter(rel => !present.has(rel));
    expect(missing).toEqual([]);
  });
});
