import { describe, it, expect } from "bun:test";
import {
  selectTools,
  needsApproval,
  getRiskTier,
} from "./toolRouter.js";

describe("selectTools", () => {
  it("always includes 8 core tools", () => {
    const tools = selectTools("hello");
    const names = tools.map((t) => t.name);
    expect(names).toContain("exec_command");
    expect(names).toContain("read_terminal");
    expect(names).toContain("read_file");
    expect(names).toContain("write_file");
    expect(names).toContain("get_working_directory");
    expect(names).toContain("web_scrape");
    expect(names).toContain("web_search");
    expect(names).toContain("batch_commands");
    expect(tools.length).toBe(8);
  });

  it("loads code search tools for search-related messages", () => {
    const tools = selectTools("search for the function definition");
    const names = tools.map((t) => t.name);
    expect(names).toContain("search_code");
    expect(names).toContain("find_files");
    expect(names).toContain("search_code_structural");
    expect(names).toContain("list_symbols");
    expect(tools.length).toBe(12); // 8 core + 4 search
  });

  it("loads code search tools for grep keyword", () => {
    const tools = selectTools("can you grep for TODO comments");
    const names = tools.map((t) => t.name);
    expect(names).toContain("search_code");
  });

  it("loads code search tools for find keyword", () => {
    const tools = selectTools("find all test files");
    const names = tools.map((t) => t.name);
    expect(names).toContain("find_files");
  });

  it("loads code search tools for class/function keywords", () => {
    for (const kw of ["class", "function", "import", "symbol", "definition"]) {
      const tools = selectTools(`where is the ${kw} defined`);
      const names = tools.map((t) => t.name);
      expect(names).toContain("search_code");
    }
  });

  it("does not duplicate tools", () => {
    const tools = selectTools("search and find code patterns");
    const names = tools.map((t) => t.name);
    const unique = new Set(names);
    expect(names.length).toBe(unique.size);
  });

  it("loads discover_tools for 'what can you do' queries", () => {
    const tools = selectTools("what can you do");
    const names = tools.map((t) => t.name);
    expect(names).toContain("discover_tools");
  });

  it("loads web_crawl and internet_search for research intent", () => {
    const tools = selectTools("research quantum computing");
    const names = tools.map((t) => t.name);
    expect(names).toContain("web_crawl");
    expect(names).toContain("discover_tools");
    expect(names).toContain("internet_search");
  });

  it("loads internet_search for 'search the web' queries", () => {
    const tools = selectTools("search the web for bitcoin prices");
    const names = tools.map((t) => t.name);
    expect(names).toContain("internet_search");
  });

  it("loads internet_search for 'google' queries", () => {
    const tools = selectTools("can you google this for me");
    const names = tools.map((t) => t.name);
    expect(names).toContain("internet_search");
  });

  it("does not load internet_search for generic messages", () => {
    const tools = selectTools("hello how are you");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("internet_search");
  });

  it("always includes web_scrape and web_search in core", () => {
    const tools = selectTools("just a normal message");
    const names = tools.map((t) => t.name);
    expect(names).toContain("web_scrape");
    expect(names).toContain("web_search");
  });
});

describe("needsApproval", () => {
  it("returns false for read-tier tools", () => {
    expect(needsApproval("read_file")).toBe(false);
    expect(needsApproval("read_terminal")).toBe(false);
    expect(needsApproval("get_working_directory")).toBe(false);
    expect(needsApproval("search_code")).toBe(false);
    expect(needsApproval("find_files")).toBe(false);
    expect(needsApproval("list_symbols")).toBe(false);
    expect(needsApproval("internet_search")).toBe(false);
  });

  it("returns true for write-tier tools", () => {
    expect(needsApproval("write_file")).toBe(true);
  });

  it("returns true for execute-tier tools", () => {
    expect(needsApproval("exec_command")).toBe(true);
  });

  it("returns false for exec_command with safe commands", () => {
    expect(needsApproval("exec_command", { command: "ls -la" })).toBe(false);
    expect(needsApproval("exec_command", { command: "cat foo.txt" })).toBe(false);
  });

  it("returns true for exec_command with non-safe commands", () => {
    expect(needsApproval("exec_command", { command: "npm install" })).toBe(true);
  });

  it("defaults unknown tools to read tier (auto-approved, e.g. MCP tools)", () => {
    expect(needsApproval("unknown_tool")).toBe(false);
  });
});

describe("getRiskTier", () => {
  it("returns correct base tiers", () => {
    expect(getRiskTier("read_file")).toBe("read");
    expect(getRiskTier("write_file")).toBe("write");
    expect(getRiskTier("exec_command")).toBe("execute");
  });

  it("escalates exec_command to destructive for rm -rf", () => {
    expect(getRiskTier("exec_command", { command: "rm -rf /tmp/foo" })).toBe(
      "destructive"
    );
  });

  it("escalates for DROP TABLE", () => {
    expect(
      getRiskTier("exec_command", {
        command: "psql -c 'DROP TABLE users'",
      })
    ).toBe("destructive");
  });

  it("escalates for git push --force", () => {
    expect(
      getRiskTier("exec_command", {
        command: "git push origin main --force",
      })
    ).toBe("destructive");
  });

  it("escalates for git reset --hard", () => {
    expect(
      getRiskTier("exec_command", { command: "git reset --hard HEAD~1" })
    ).toBe("destructive");
  });

  it("downgrades safe read-only commands to read tier", () => {
    expect(getRiskTier("exec_command", { command: "ls -la" })).toBe("read");
    expect(getRiskTier("exec_command", { command: "cat file.txt" })).toBe("read");
    expect(getRiskTier("exec_command", { command: "git status" })).toBe("read");
    expect(getRiskTier("exec_command", { command: "tree src/" })).toBe("read");
    expect(getRiskTier("exec_command", { command: "pwd" })).toBe("read");
    expect(getRiskTier("exec_command", { command: "grep -r foo ." })).toBe("read");
  });

  it("keeps execute tier for non-safe commands", () => {
    expect(getRiskTier("exec_command", { command: "npm install" })).toBe("execute");
    expect(getRiskTier("exec_command", { command: "make build" })).toBe("execute");
    expect(getRiskTier("exec_command", { command: "python script.py" })).toBe("execute");
  });

  it("does not downgrade ssh_run safe commands (only exec_command)", () => {
    expect(getRiskTier("ssh_run", { command: "ls -la" })).toBe("execute");
  });
});
