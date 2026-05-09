import { describe, it, expect, beforeEach, afterAll } from "bun:test";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "../../../config/paths.js";
import { __resetDisabledCacheForTests, reloadDisabledTools } from "../../../config/builtinToolState.js";
import { selectToolsWithMeta } from "../../../services/tools/toolRouter.js";

const PATH = join(SERVER_DATA_DIR, "builtin-tools.json");
const backup = readFileSync(PATH, "utf-8");

function setDisabled(list: string[]) {
  writeFileSync(PATH, JSON.stringify({ builtinTools: list }));
  reloadDisabledTools();
}

describe("toolRouter disabled-list filter", () => {
  beforeEach(() => __resetDisabledCacheForTests());
  afterAll(() => {
    // Restore the on-disk backup AND drop the in-memory cache so other
    // test files in the same `bun test` run don't observe the disabled
    // list this suite seeded (caused stray web_crawl filter in
    // toolRouter.test.ts when suites ran together).
    writeFileSync(PATH, backup);
    __resetDisabledCacheForTests();
  });

  it("AC-B6: disabled web_crawl is absent from selectToolsWithMeta('crawl https://x')", () => {
    setDisabled(["web_crawl"]);
    const { tools } = selectToolsWithMeta("crawl https://example.com");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("web_crawl");
  });

  it("AC-B7: disabled exec_command STILL appears (always-on override)", () => {
    setDisabled(["exec_command"]);
    const { tools } = selectToolsWithMeta("run ls");
    const names = tools.map((t) => t.name);
    expect(names).toContain("exec_command");
  });

  it("AC-B8: after writing a new disabled list + reload, next call sees update", () => {
    setDisabled([]);
    const before = selectToolsWithMeta("crawl https://x").tools.map((t) => t.name);
    expect(before).toContain("web_crawl");
    setDisabled(["web_crawl"]);
    const after = selectToolsWithMeta("crawl https://x").tools.map((t) => t.name);
    expect(after).not.toContain("web_crawl");
  });
});
