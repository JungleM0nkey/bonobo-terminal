/**
 * write_files tool — cwd containment, partial-failure, size caps.
 * Phase E5 of docs/roadmaps/2026-05-11-orchestrator-multi-step-finish-rate.md.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, existsSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Import for side-effect: registers `write_files` in the toolExecutor.
import "../../../tools/core/writeFiles.js";
import {
  WRITE_FILES_MAX_COUNT,
  WRITE_FILES_MAX_TOTAL_BYTES,
} from "../../../tools/core/writeFiles.js";

import { executeTool } from "../../../services/tools/toolExecutor.js";
import { getSessionState } from "../../../services/sessionState.js";

let workDir = "";
let convId = "";

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), "write-files-test-"));
  convId = `test-conv-${Math.random().toString(36).slice(2)}`;
  // Seed the per-conversation cwd so the handler resolves relative paths
  // inside the tmpdir + the pathGuard's containment check honours that cwd.
  getSessionState(convId).setCwd(workDir);
});

afterEach(() => {
  rmSync(workDir, { recursive: true, force: true });
});

async function run(args: Record<string, unknown>) {
  return executeTool(
    convId,
    { id: "tc-1", name: "write_files", arguments: args },
    undefined,
    { skipApproval: true },
  );
}

describe("write_files", () => {
  it("writes multiple files in a single approval", async () => {
    const result = await run({
      files: [
        { path: "a.txt", content: "alpha" },
        { path: "nested/b.txt", content: "beta beta" },
      ],
    });
    expect(result.status).toBe("success");
    expect(readFileSync(join(workDir, "a.txt"), "utf8")).toBe("alpha");
    expect(readFileSync(join(workDir, "nested/b.txt"), "utf8")).toBe("beta beta");
    expect(result.content).toContain("[OK]  a.txt");
    expect(result.content).toContain("[OK]  nested/b.txt");
    expect(result.content).toContain("2/2 files written");
  });

  it("blocks paths that escape the conversation cwd (partial failure)", async () => {
    const result = await run({
      files: [
        { path: "ok.txt", content: "inside" },
        { path: "../outside.txt", content: "escape attempt" },
      ],
    });
    expect(result.status).toBe("success"); // best-effort — overall is "success"
    expect(existsSync(join(workDir, "ok.txt"))).toBe(true);
    expect(existsSync(join(workDir, "../outside.txt"))).toBe(false);
    expect(result.content).toContain("[OK]  ok.txt");
    expect(result.content).toContain("[FAIL] ../outside.txt");
    expect(result.content).toContain("1/2 files written");
  });

  it("rejects the whole batch when total content exceeds the size cap", async () => {
    const big = "x".repeat(WRITE_FILES_MAX_TOTAL_BYTES + 1);
    const result = await run({ files: [{ path: "big.txt", content: big }] });
    expect(result.status).toBe("success"); // handler returned a string, not threw
    expect(result.content).toContain("exceeds the");
    expect(result.content).toContain("MB cap");
    expect(existsSync(join(workDir, "big.txt"))).toBe(false);
  });

  it("rejects the whole batch when count exceeds the cap", async () => {
    const files = Array.from({ length: WRITE_FILES_MAX_COUNT + 1 }, (_, i) => ({
      path: `f${i}.txt`,
      content: "x",
    }));
    const result = await run({ files });
    expect(result.content).toContain(`exceeds the ${WRITE_FILES_MAX_COUNT}-file cap`);
    expect(existsSync(join(workDir, "f0.txt"))).toBe(false);
  });

  it("reports a meaningful error for missing/invalid args", async () => {
    const r1 = await run({ files: "not-an-array" });
    expect(r1.content).toContain("must be an array");
    const r2 = await run({ files: [] });
    expect(r2.content).toContain("no files supplied");
    const r3 = await run({ files: [{ content: "no path" }] });
    expect(r3.content).toContain("path is required");
  });

  it("records bytes-written per file (utf8 byte count, not char count)", async () => {
    // Multibyte char: each "é" is 2 bytes in UTF-8.
    const result = await run({ files: [{ path: "fr.txt", content: "café" }] });
    expect(result.status).toBe("success");
    const bytes = statSync(join(workDir, "fr.txt")).size;
    expect(bytes).toBe(5); // "café" = 4 chars, 5 bytes
    expect(result.content).toContain("(5 bytes)");
  });
});
