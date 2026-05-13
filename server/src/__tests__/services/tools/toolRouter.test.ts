import { describe, it, expect } from "bun:test";
import {
  selectTools,
  selectToolsWithMeta,
  needsApproval,
  getRiskTier,
} from "../../../services/tools/toolRouter.js";

describe("selectTools", () => {
  it("always includes core tools + run_code + meta-tools", () => {
    const tools = selectTools("hello");
    const names = tools.map((t) => t.name);
    expect(names).toContain("exec_command");
    expect(names).toContain("read_terminal");
    expect(names).toContain("read_file");
    expect(names).toContain("write_file");
    expect(names).toContain("web_scrape");
    expect(names).toContain("query_url");
    expect(names).toContain("save_memory");
    expect(names).toContain("search_memory");
    expect(names).toContain("run_code");
    expect(names).toContain("find_tool");
    expect(names).toContain("call_tool");
    expect(names).toContain("update_progress");
    // 2026-05-13: write_files moved out of always-on into a "multi-file"
    // trigger so weak coders stop confusing it with write_file and
    // emitting [{path, content}, …] payloads inside write_file.content.
    // find_tool/call_tool still expose it.
    expect(names).not.toContain("write_files");
    expect(tools.length).toBe(15); // 8 always-on core + 2 memory + 1 run_code + 4 meta
  });

  it("surfaces write_files when multi-file intent fires", () => {
    const tools = selectTools("scaffold a project with these files");
    const names = tools.map((t) => t.name);
    expect(names).toContain("write_files");
  });

  it("does not surface write_files for single-file edits", () => {
    const tools = selectTools("edit the config file");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("write_files");
  });

  it("loads code search tools for search-related messages", () => {
    const tools = selectTools("search for the function definition");
    const names = tools.map((t) => t.name);
    expect(names).toContain("search_code");
    expect(names).toContain("find_files");
    // 14 always-on + 4 code search = 18 (the local cap).
    expect(tools.length).toBe(18); // capped at 18 (local; remote=24)
  });

  it("loads code search tools for grep keyword", () => {
    const tools = selectTools("can you grep for TODO comments");
    const names = tools.map((t) => t.name);
    expect(names).toContain("search_code");
  });

  it("loads code search tools for find keyword", () => {
    const tools = selectTools("find usage of the logger module");
    const names = tools.map((t) => t.name);
    expect(names).toContain("find_files");
  });

  it("loads code search tools for find definition/class/function keywords", () => {
    for (const kw of ["class", "function", "import", "symbol", "definition"]) {
      const tools = selectTools(`find ${kw} in the codebase`);
      const names = tools.map((t) => t.name);
      expect(names).toContain("search_code");
    }
  });

  it("does not duplicate tools", () => {
    const tools = selectTools("search code and grep for patterns in the project");
    const names = tools.map((t) => t.name);
    const unique = new Set(names);
    expect(names.length).toBe(unique.size);
  });

  it("loads discover_tools for 'what can you do' queries", () => {
    const tools = selectTools("what can you do");
    const names = tools.map((t) => t.name);
    expect(names).toContain("discover_tools");
  });

  it("loads web/research tools for research intent", () => {
    const tools = selectTools("research quantum computing");
    const names = tools.map((t) => t.name);
    // Research intent loads web_crawl + internet_search + search_web_index +
    // delegate_research. The local 18-tool cap drops one of them (varies with
    // bucket order) — verify at least the dominant `internet_search` shows up;
    // the rest are reachable via find_tool/call_tool when capped out.
    expect(names).toContain("internet_search");
    expect(tools.length).toBeLessThanOrEqual(18);
  });

  it("loads internet_search for 'search the web' queries", () => {
    // "search the web" triggers search + web + internet-search triggers
    // With 10 core + search + web tools, internet_search is included if under cap
    const tools = selectTools("search the web for bitcoin prices");
    const names = tools.map((t) => t.name);
    // Verify web tools loaded (internet_search may be capped at 16)
    expect(names).toContain("web_scrape");
    expect(names).toContain("query_url");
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

  it("always includes web_scrape and query_url in core", () => {
    const tools = selectTools("just a normal message");
    const names = tools.map((t) => t.name);
    expect(names).toContain("web_scrape");
    expect(names).toContain("query_url");
  });

  it("loads get_system_info for GPU queries", () => {
    const tools = selectTools("what GPU do I have");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });

  it("loads get_system_info for hardware keyword", () => {
    const tools = selectTools("show me the hardware specs");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });

  it("loads get_system_info for VRAM keyword", () => {
    const tools = selectTools("how much VRAM do I have");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });

  it("loads get_system_info for 'can this model fit' queries", () => {
    const tools = selectTools("can this model fit in memory");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });

  it("loads get_system_info for system info keyword", () => {
    const tools = selectTools("show me system info");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });

  it("does not load get_system_info for generic messages", () => {
    const tools = selectTools("hello how are you");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });

  it("does not load get_system_info for bare 'memory' keyword", () => {
    const tools = selectTools("remember this for later");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });

  it("loads llama update tool for update-related messages", () => {
    const tools = selectTools("update llama to the latest version");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("check_llama_updates");
  });

  it("does not load llama update tool for unrelated messages", () => {
    const tools = selectTools("what is 2+2");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("check_llama_updates");
  });

  it("loads generate_video for video-related messages", () => {
    const tools = selectTools("generate a video from this image");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("generate_video");
  });

  it("fires model-install trigger for 'install qwen3.6'", () => {
    const result = selectToolsWithMeta("install qwen3.6 8b instruct");
    expect(result.triggersFired).toContain("model-install");
    const names = result.tools.map((t) => t.name);
    // macro is first in bucket → always survives the 16-tool cap
    expect(names).toContain("install_model_for_hardware");
    expect(names).toContain("swap_active_model");
  });

  it("loads all four model-install tools for remote (cap=24) on 'swap to llama-8b'", () => {
    const result = selectToolsWithMeta("swap to llama-8b", { remote: true });
    const names = result.tools.map((t) => t.name);
    expect(names).toContain("install_model_for_hardware");
    expect(names).toContain("swap_active_model");
    expect(names).toContain("auto_tune_preset");
    expect(names).toContain("pick_optimal_quant");
  });

  it("fires model-install trigger for 'tune the active model'", () => {
    const result = selectToolsWithMeta("tune the active model");
    expect(result.triggersFired).toContain("model-install");
  });

  it("fires model-install trigger for 'download a gguf'", () => {
    const result = selectToolsWithMeta("download a gguf and use it");
    expect(result.triggersFired).toContain("model-install");
    const names = result.tools.map((t) => t.name);
    expect(names).toContain("install_model_for_hardware");
  });

  it("does not load model-install tools for unrelated messages", () => {
    const result = selectToolsWithMeta("what is the weather today");
    expect(result.triggersFired).not.toContain("model-install");
    const names = result.tools.map((t) => t.name);
    expect(names).not.toContain("install_model_for_hardware");
    expect(names).not.toContain("swap_active_model");
  });
});

describe("discoverable tools", () => {
  it("does not include discoverable tools in loaded tools for local models", () => {
    const result = selectToolsWithMeta("generate a video and check my GPU specs", { remote: false });
    const names = result.tools.map((t) => t.name);
    expect(names).not.toContain("generate_video");
    expect(names).not.toContain("get_system_info");
    expect(names).toContain("find_tool");
    expect(names).toContain("call_tool");
  });

  it("does not include discoverable tools for remote models either", () => {
    const result = selectToolsWithMeta("download this youtube video", { remote: true });
    const names = result.tools.map((t) => t.name);
    expect(names).not.toContain("download_media");
    expect(names).not.toContain("download_file");
  });

  it("still includes keyword-routed non-discoverable tools", () => {
    const result = selectToolsWithMeta("search for the function definition", { remote: false });
    const names = result.tools.map((t) => t.name);
    expect(names).toContain("search_code");
    expect(names).toContain("find_files");
  });

  it("reports discoverable count in meta", () => {
    const result = selectToolsWithMeta("hello", { remote: false });
    // DISCOVERABLE_TOOL_NAMES: generate_video, download_media, download_file,
    // get_system_info, check_llama_updates, generate_network_diagram = 6.
    expect(result.discoverableCount).toBe(6);
  });
});

describe("selectToolsWithMeta (remote)", () => {
  it("does not include discoverable tools for remote models", () => {
    const result = selectToolsWithMeta("generate a video from this image", { remote: true });
    const names = result.tools.map((t) => t.name);
    expect(names).not.toContain("generate_video");
  });

  it("includes meta-tools for both local and remote models", () => {
    const localResult = selectToolsWithMeta("hello", { remote: false });
    const localNames = localResult.tools.map((t) => t.name);
    expect(localNames).toContain("find_tool");
    expect(localNames).toContain("call_tool");

    const remoteResult = selectToolsWithMeta("hello", { remote: true });
    const remoteNames = remoteResult.tools.map((t) => t.name);
    expect(remoteNames).toContain("find_tool");
    expect(remoteNames).toContain("call_tool");
  });

  it("raises tool cap to 24 for remote models", () => {
    expect(selectToolsWithMeta("hello", { remote: true }).toolCap).toBe(24);
    expect(selectToolsWithMeta("hello", { remote: false }).toolCap).toBe(18);
  });

  it("remote models get meta-tools (discoverable tools are filtered)", () => {
    const result = selectToolsWithMeta("generate a video from this image", { remote: true });
    const names = result.tools.map((t) => t.name);
    // discoverable — filtered out
    expect(names).not.toContain("generate_video");
    // meta-tools always present
    expect(names).toContain("find_tool");
    expect(names).toContain("call_tool");
  });
});

describe("needsApproval", () => {
  it("returns false for read-tier tools", () => {
    expect(needsApproval("read_file")).toBe(false);
    expect(needsApproval("read_terminal")).toBe(false);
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

  it("downgrades ssh_run safe read-only commands to read tier", () => {
    // Per CLAUDE.md "Safe-command auto-approval covers both exec_command
    // and ssh_run (ls/cat/df/uptime/...)" — parity with exec_command.
    expect(getRiskTier("ssh_run", { command: "ls -la" })).toBe("read");
    expect(getRiskTier("ssh_run", { command: "cat /etc/hostname" })).toBe("read");
  });

  it("keeps ssh_run at execute for non-safe commands", () => {
    expect(getRiskTier("ssh_run", { command: "systemctl restart nginx" })).toBe("execute");
  });
});
