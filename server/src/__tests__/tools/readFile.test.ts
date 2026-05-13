import { describe, it, expect, beforeAll } from "bun:test";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

// Import tools to register them
import "../../tools/index.js";
import { executeTool } from "../../services/tools/toolExecutor.js";
import { getSessionState } from "../../services/sessionState.js";

const TEST_DIR = join(import.meta.dir, "../../.test-sandbox");
const CONV_ID = "path-traversal-test";
const TRAILER_CONV_ID = "read-trailer-test";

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
    // realpathSync may return "file not found" or guard returns the path-outside-cwd error
    expect(result.content).toMatch(/path is outside the conversation cwd|file not found/);
  });

  it("blocks absolute path outside CWD", async () => {
    const result = await executeTool(CONV_ID, {
      id: "t3",
      name: "read_file",
      arguments: { path: "/etc/passwd" },
    });
    expect(result.content).toMatch(/path is outside the conversation cwd|file not found/);
  });

  it("blocks symlink-like traversal", async () => {
    const result = await executeTool(CONV_ID, {
      id: "t4",
      name: "read_file",
      arguments: { path: "subdir/../../etc/shadow" },
    });
    expect(result.content).toMatch(/path is outside the conversation cwd|file not found/);
  });
});

describe("read_file byte/line trailer (Phase D3)", () => {
  beforeAll(() => {
    mkdirSync(TEST_DIR, { recursive: true });
    writeFileSync(join(TEST_DIR, "small.txt"), "line1\nline2\nline3\n");
    // A multi-thousand-line file to exercise the truncation trailer.
    const bigLines = Array.from({ length: 250 }, (_, i) => `row ${i}`).join("\n");
    writeFileSync(join(TEST_DIR, "big.txt"), bigLines);
    getSessionState(TRAILER_CONV_ID, TEST_DIR);
  });

  it("appends an 'end of file' trailer for fully-read files", async () => {
    const result = await executeTool(TRAILER_CONV_ID, {
      id: "tr1",
      name: "read_file",
      arguments: { path: "small.txt", max_lines: 100 },
    });
    expect(result.status).toBe("success");
    expect(result.content).toContain("line1");
    expect(result.content).toMatch(/\[read complete:\s*\d+\s*bytes\s*\/\s*\d+\s*lines, end of file\]/);
  });

  it("appends a 'read truncated' trailer when output is capped", async () => {
    const result = await executeTool(TRAILER_CONV_ID, {
      id: "tr2",
      name: "read_file",
      arguments: { path: "big.txt", max_lines: 50 },
    });
    expect(result.status).toBe("success");
    expect(result.content).toContain("row 0");
    expect(result.content).toMatch(/\[read truncated:.*\d+\s*of\s*\d+\s*lines shown/);
    expect(result.content).toContain("sed -n");
  });
});
