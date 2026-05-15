/**
 * Frontend auth-hygiene assertions.
 *
 * Prevents regressions of the "Skills tab unauthorized" class of bug:
 *   1. A frontend file reads the auth token from a hard-coded localStorage key
 *      that drifts from the canonical "ta-auth-token" defined in services/api.ts.
 *   2. A frontend file calls raw fetch() instead of apiFetch(), bypassing the
 *      Authorization header injection AND the 401 → ta:auth-required event flow
 *      that drives <AuthRequiredBanner>.
 *
 * Both bugs are invisible until runtime. Mirrors the assertNoToolTierDrift()
 * precedent — a single hygiene assertion that fails loud at test time.
 */
import { describe, test, expect } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "../../../..");
const SRC_DIR = join(REPO_ROOT, "src");

// Files allowed to own the canonical auth primitives.
const TOKEN_KEY_ALLOWLIST = new Set<string>(["services/api.ts"]);

/**
 * Files allowed to call raw fetch() because they need streaming response
 * bodies (SSE) — apiFetch() works but obscures the streaming contract.
 * Each entry must read its token via getAuthToken() / settings store,
 * not via a hard-coded localStorage key (test 1 enforces that).
 *
 * Adding a new entry should be rare — prefer apiFetch() unless you genuinely
 * need to consume `res.body` as a stream.
 */
const STREAMING_FETCH_ALLOWLIST = new Set<string>([
  "services/chat/streamChat.ts",                        // POST /api/chat (SSE) + POST /api/chat/upload (multipart)
  "services/downloadService.ts",                        // GET /api/downloads/:id/progress (SSE)
  "services/modelPortal/progress.ts",                   // GET /api/models/download/:id/progress (SSE)
  "hooks/modelPortal/useModelPortalEvents.ts",          // GET /api/models/events (long-lived SSE w/ backoff)
  "hooks/modelPortal/useInstallRun.ts",                 // GET /api/install-runs/:id/events (SSE)
  "hooks/projects/useProjectFilesWatcher.ts",           // GET /api/projects/:id/files/watch (SSE)
  "hooks/hosts/useHostHealth.ts",                       // GET /api/system/host-health/stream (SSE)
  "hooks/onboarding/useAuthBootstrapStatus.ts",         // GET /api/system/auth-bootstrap-status (public, no auth)
]);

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

/**
 * Strip line comments, block comments, and string/template literals so regex
 * scans don't false-positive on `// fetch(...)` notes or `"fetch("` inside docs.
 * Approximate but good enough for hygiene checks.
 */
function stripStringsAndComments(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    // line comment
    if (ch === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    // block comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    // string / template literal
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

describe("frontend auth hygiene", () => {
  const files = frontendFiles();

  test("frontend files were discovered (sanity)", () => {
    // Guard against the glob silently matching nothing if the repo layout shifts.
    expect(files.length).toBeGreaterThan(50);
  });

  test("no localStorage auth-token reads outside services/api.ts", () => {
    const pattern = /localStorage\.(?:get|set|remove)Item\s*\(\s*["'`][^"'`]*[Aa]uth[^"'`]*["'`]/;
    const offenders = files
      .filter(f => !TOKEN_KEY_ALLOWLIST.has(f.rel))
      .filter(f => pattern.test(stripStringsAndComments(f.content)))
      .map(f => f.rel);
    expect(offenders).toEqual([]);
  });

  test("no raw fetch() in src/hooks/ or src/services/ (use apiFetch)", () => {
    // Negative lookbehind avoids matching `apiFetch(`, `myFetch(`, `.fetch(`, etc.
    const pattern = /(?<![\w.])fetch\s*\(/;
    const offenders = files
      .filter(f => f.rel.startsWith("hooks/") || f.rel.startsWith("services/"))
      .filter(f => !TOKEN_KEY_ALLOWLIST.has(f.rel))
      .filter(f => !STREAMING_FETCH_ALLOWLIST.has(f.rel))
      .filter(f => pattern.test(stripStringsAndComments(f.content)))
      .map(f => f.rel);
    expect(offenders).toEqual([]);
  });

  test("streaming-fetch allowlist entries actually exist (no rot)", () => {
    const present = new Set(files.map(f => f.rel));
    const missing = [...STREAMING_FETCH_ALLOWLIST].filter(rel => !present.has(rel));
    expect(missing).toEqual([]);
  });
});
