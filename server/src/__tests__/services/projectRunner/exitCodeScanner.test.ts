import { describe, test, expect } from "bun:test";
import {
  createExitCodeScanner,
  type Suggestion,
} from "../../../services/projectRunner/exitCodeScanner.js";
import { createLogBuffer } from "../../../services/projectRunner/logBuffer.js";

function appendLine(
  buf: ReturnType<typeof createLogBuffer>,
  line: string,
  stream: "stdout" | "stderr" = "stderr",
): void {
  buf.append({ ts: Date.now(), stream, line });
  buf.flushSubscribers();
}

describe("exitCodeScanner", () => {
  test("Bun framework + MODULE_NOT_FOUND emits install-dep with `bun install`", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, "bun", (s) => seen.push(s));

    appendLine(buf, "Error: MODULE_NOT_FOUND: ./missing");

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      kind: "install-dep",
      framework: "bun",
      command: "bun install",
    });
    expect(seen[0].hint).toContain("bun install");
    expect(typeof seen[0].ts).toBe("number");
  });

  test("Bun + Cannot find module emits install-dep", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, "bun", (s) => seen.push(s));

    appendLine(buf, "Error: Cannot find module 'react'");

    expect(seen).toHaveLength(1);
    expect(seen[0].command).toBe("bun install");
  });

  test("npm framework emits `npm install` (not `bun install`)", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, "npm", (s) => seen.push(s));

    appendLine(buf, "MODULE_NOT_FOUND");

    expect(seen).toHaveLength(1);
    expect(seen[0].command).toBe("npm install");
  });

  test("Flask + ModuleNotFoundError emits pip install -r requirements.txt", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, "flask", (s) => seen.push(s));

    appendLine(buf, "ModuleNotFoundError: No module named 'foo'");

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      kind: "install-dep",
      framework: "flask",
      command: "pip install -r requirements.txt",
    });
  });

  test("FastAPI + ImportError emits pip install suggestion", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, "fastapi", (s) => seen.push(s));

    appendLine(buf, "ImportError: cannot import name 'X' from 'Y'");

    expect(seen).toHaveLength(1);
    expect(seen[0].command).toBe("pip install -r requirements.txt");
  });

  test("Duplicate matches within 5s emit only once (debounce)", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    let t = 1_000_000;
    createExitCodeScanner(buf, "bun", (s) => seen.push(s), () => t);

    appendLine(buf, "MODULE_NOT_FOUND ./a");
    t += 100;
    appendLine(buf, "MODULE_NOT_FOUND ./b");
    t += 2000;
    appendLine(buf, "Cannot find module 'c'");

    expect(seen).toHaveLength(1);
  });

  test("Duplicate matches AFTER 5s window emit again", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    let t = 1_000_000;
    createExitCodeScanner(buf, "bun", (s) => seen.push(s), () => t);

    appendLine(buf, "MODULE_NOT_FOUND ./a");
    t += 6_000;
    appendLine(buf, "MODULE_NOT_FOUND ./b");

    expect(seen).toHaveLength(2);
  });

  test("Unrelated line emits nothing", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, "bun", (s) => seen.push(s));

    appendLine(buf, "vite v6.0.0 ready in 234 ms");
    appendLine(buf, "Local: http://localhost:5173");

    expect(seen).toHaveLength(0);
  });

  test("Unknown / 'other' framework is a no-op", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, "other", (s) => seen.push(s));

    appendLine(buf, "MODULE_NOT_FOUND");
    appendLine(buf, "ModuleNotFoundError: No module named 'x'");

    expect(seen).toHaveLength(0);
  });

  test("undefined framework is a no-op", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, undefined, (s) => seen.push(s));

    appendLine(buf, "MODULE_NOT_FOUND");

    expect(seen).toHaveLength(0);
  });

  test("dispose() stops further subscriptions", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    const h = createExitCodeScanner(buf, "bun", (s) => seen.push(s));

    h.dispose();
    appendLine(buf, "MODULE_NOT_FOUND");

    expect(seen).toHaveLength(0);
  });

  test("Flask patterns do not match Bun-framework signals", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, "flask", (s) => seen.push(s));

    appendLine(buf, "MODULE_NOT_FOUND");
    appendLine(buf, "Cannot find module 'foo'");

    expect(seen).toHaveLength(0);
  });

  test("Bun patterns do not match Python signals", () => {
    const buf = createLogBuffer();
    const seen: Suggestion[] = [];
    createExitCodeScanner(buf, "bun", (s) => seen.push(s));

    appendLine(buf, "ModuleNotFoundError: No module named 'foo'");

    expect(seen).toHaveLength(0);
  });
});
