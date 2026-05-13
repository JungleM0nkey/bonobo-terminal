/**
 * write_file tool — structured-garbage guardrail.
 *
 * Catches the Qwen3-Coder failure mode where the model passes a
 * `[{path, content}, …]` write_files-shaped payload into write_file's
 * `content: string` field, silently corrupting the destination file.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Import for side-effect: registers `write_file` in the toolExecutor.
import "../../../tools/core/writeFile.js";

import { executeTool } from "../../../services/tools/toolExecutor.js";
import { getSessionState } from "../../../services/sessionState.js";
import { __setDbPathForTest } from "../../../services/stores/projectStore.js";

let workDir = "";
let convId = "";
let dbRoot = "";

// Isolate projects.db so write_file's projectTracker side-effect doesn't
// pollute the production ~/.bonobo-terminal/projects.db with one
// `write-file-test-XXXXXX` row per test.
beforeAll(() => {
  dbRoot = mkdtempSync(join(tmpdir(), "wf-test-db-"));
  __setDbPathForTest(join(dbRoot, "projects.db"));
});

afterAll(() => {
  __setDbPathForTest(null);
  rmSync(dbRoot, { recursive: true, force: true });
});

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), "write-file-test-"));
  convId = `test-conv-${Math.random().toString(36).slice(2)}`;
  getSessionState(convId).setCwd(workDir);
});

afterEach(() => {
  rmSync(workDir, { recursive: true, force: true });
});

async function run(args: Record<string, unknown>) {
  return executeTool(
    convId,
    { id: "tc-1", name: "write_file", arguments: args },
    undefined,
    { skipApproval: true },
  );
}

describe("write_file — structured-garbage guardrail", () => {
  it("rejects write_files-shaped payload passed into content", async () => {
    const garbage =
      "[{'./config.js': 'import { hexToRgb', './color.js': 'import { createState'}, {'./state.js': 'TOOLS.forEach'}]";
    const result = await run({ path: "src/app.js", content: garbage });

    expect(result.content).toContain("starts with '[{'");
    expect(result.content).toContain("write_files");
    // File must NOT have been written.
    expect(existsSync(join(workDir, "src/app.js"))).toBe(false);
  });

  it("allows top-level JSON arrays for .json files", async () => {
    const json = '[{"name": "a"}, {"name": "b"}]';
    const result = await run({ path: "data.json", content: json });

    expect(result.status).toBe("success");
    expect(readFileSync(join(workDir, "data.json"), "utf8")).toBe(json);
  });

  it("allows top-level JSON arrays for .jsonl files", async () => {
    const jsonl = '[{"event": "x"}]\n[{"event": "y"}]';
    const result = await run({ path: "log.jsonl", content: jsonl });

    expect(result.status).toBe("success");
  });

  it("writes normal source code unchanged", async () => {
    const src =
      "import { createState } from './state.js';\nconst x = 1;\nexport function main() { return x; }\n";
    const result = await run({ path: "src/app.js", content: src });

    expect(result.status).toBe("success");
    expect(readFileSync(join(workDir, "src/app.js"), "utf8")).toBe(src);
  });

  it("does not false-positive on code that contains [{ later in the file", async () => {
    const src = "const xs = [{ id: 1 }, { id: 2 }];\nexport default xs;\n";
    const result = await run({ path: "list.ts", content: src });

    expect(result.status).toBe("success");
  });

  it("ignores leading whitespace before [{", async () => {
    const garbage = "  \n  [{'a.js': 'foo'}]";
    const result = await run({ path: "module.ts", content: garbage });

    expect(result.content).toContain("starts with '[{'");
    expect(existsSync(join(workDir, "module.ts"))).toBe(false);
  });
});
