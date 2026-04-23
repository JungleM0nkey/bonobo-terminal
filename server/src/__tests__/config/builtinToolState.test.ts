import { describe, it, expect, beforeEach, afterAll } from "bun:test";
import { writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { getDisabledTools, reloadDisabledTools, __resetDisabledCacheForTests } from "../../config/builtinToolState.js";

const PATH = join(SERVER_DATA_DIR, "builtin-tools.json");
let backup: string | null = null;

describe("builtinToolState — AC-B9 corrupt JSON recovery", () => {
  beforeEach(() => {
    // Snapshot + reset
    if (existsSync(PATH)) {
      backup = Bun.file(PATH).text ? require("node:fs").readFileSync(PATH, "utf-8") : null;
    }
    __resetDisabledCacheForTests();
  });

  afterAll(() => {
    // Restore
    if (backup !== null) writeFileSync(PATH, backup);
    __resetDisabledCacheForTests();
  });

  it("valid JSON with empty list → empty Set", () => {
    writeFileSync(PATH, JSON.stringify({ builtinTools: [] }));
    reloadDisabledTools();
    expect(getDisabledTools().size).toBe(0);
  });

  it("valid JSON with entries → populated Set", () => {
    writeFileSync(PATH, JSON.stringify({ builtinTools: ["web_crawl", "generate_video"] }));
    reloadDisabledTools();
    const s = getDisabledTools();
    expect(s.has("web_crawl")).toBe(true);
    expect(s.has("generate_video")).toBe(true);
    expect(s.size).toBe(2);
  });

  it("corrupt JSON on disk → empty Set (fallback) + no throw", () => {
    writeFileSync(PATH, "{ this is not valid JSON");
    __resetDisabledCacheForTests();
    expect(() => getDisabledTools()).not.toThrow();
    expect(getDisabledTools().size).toBe(0);
  });
});
