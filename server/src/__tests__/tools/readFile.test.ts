import { describe, it, expect, beforeAll } from "bun:test";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

// Import tools to register them
import "../../tools/index.js";
import { executeTool } from "../../services/tools/toolExecutor.js";
import { getSessionState } from "../../services/sessionState.js";

const TEST_DIR = join(import.meta.dir, "../../.test-sandbox");
const CONV_ID = "path-traversal-test";

describe("read_file path traversal", () => {
  beforeAll(() => {
    mkdirSync(TEST_DIR, { recursive: true });
    writeFileSync(join(TEST_DIR, "allowed.txt"), "allowed content");
    // Set session CWD to test dir
    getSessionState(CONV_ID, TEST_DIR);
  });

  it("allows files within CWD", async () => {
    const result = await executeTool(CONV_ID, {
      id: "t1",
      name: "read_file",
      arguments: { path: "allowed.txt" },
    });
    expect(result.status).toBe("success");
    expect(result.content).toContain("allowed content");
  });

  it("blocks path traversal with ../", async () => {
    const result = await executeTool(CONV_ID, {
      id: "t2",
      name: "read_file",
      arguments: { path: "../../etc/passwd" },
    });
    // realpathSync may return "file not found" or guard returns "path must be within"
    expect(result.content).toMatch(/path must be within the working directory|file not found/);
  });

  it("blocks absolute path outside CWD", async () => {
    const result = await executeTool(CONV_ID, {
      id: "t3",
      name: "read_file",
      arguments: { path: "/etc/passwd" },
    });
    expect(result.content).toMatch(/path must be within the working directory|file not found/);
  });

  it("blocks symlink-like traversal", async () => {
    const result = await executeTool(CONV_ID, {
      id: "t4",
      name: "read_file",
      arguments: { path: "subdir/../../etc/shadow" },
    });
    expect(result.content).toMatch(/path must be within the working directory|file not found/);
  });
});
