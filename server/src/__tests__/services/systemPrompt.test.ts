/**
 * Unit tests for buildSystemPrompt — verifies tool injection, native tool calling,
 * repomap, session state, SSH context, and environment variables in output.
 * Also covers formatToolForPrompt strip behaviour (client-only fields must not leak).
 */
import { describe, it, expect } from "bun:test";
import { buildSystemPrompt, formatToolForPrompt } from "../../services/systemPrompt.js";
import type { ToolDefinition } from "../../types/index.js";

describe("formatToolForPrompt", () => {
  it("strips client-only fields (annotations, title, category, riskTier, deprecated)", () => {
    const tool: ToolDefinition = {
      name: "x",
      title: "Tool X",
      category: "system",
      description: "A test tool.",
      parameters: { type: "object", properties: {} },
      riskTier: "execute",
      deprecated: false,
      annotations: {
        readOnlyHint: true,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    };
    const out = JSON.parse(formatToolForPrompt(tool));
    expect(out.function).toHaveProperty("name");
    expect(out.function).toHaveProperty("description");
    expect(out.function).toHaveProperty("parameters");
    expect(out.function).not.toHaveProperty("title");
    expect(out.function).not.toHaveProperty("category");
    expect(out.function).not.toHaveProperty("riskTier");
    expect(out.function).not.toHaveProperty("deprecated");
    expect(out.function).not.toHaveProperty("annotations");
  });
});

const makeTool = (name: string): ToolDefinition => ({
  name,
  description: `Description for ${name}`,
  parameters: { type: "object", properties: { arg: { type: "string" } } },
  riskTier: "read",
});

describe("buildSystemPrompt", () => {
  it("works with an empty tools array", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
    });
    // Should still produce a valid prompt with the base instructions
    expect(result).toContain("terminal agent");
    expect(result).toContain("<tools>");
    // Empty tools block — no function JSON objects inside
    expect(result).toContain("<tools>\n\n</tools>");
  });

  it("includes <tools> block when tools are provided", () => {
    const tools = [makeTool("exec_command"), makeTool("read_file")];
    const result = buildSystemPrompt({
      cwd: "/home/user",
      tools,
    });
    expect(result).toContain("<tools>");
    expect(result).toContain("exec_command");
    expect(result).toContain("read_file");
    // Tool definitions should be JSON objects
    expect(result).toContain('"type":"function"');
  });

  it("with nativeToolCalling=true does NOT include <tools> and HAS Guidelines", () => {
    const tools = [makeTool("exec_command")];
    const result = buildSystemPrompt({
      cwd: "/home/user",
      tools,
      nativeToolCalling: true,
    });
    // No <tools> block when native tool calling is active
    expect(result).not.toContain("<tools>");
    expect(result).not.toContain("<tool_call>");
    expect(result).not.toContain("Function calls MUST follow");
    // Guidelines should still be present
    expect(result).toContain("## Tool Guidelines");
    expect(result).toContain("read_terminal");
  });

  it("with nativeToolCalling=false includes <tools> and XML format instructions", () => {
    const tools = [makeTool("search_code")];
    const result = buildSystemPrompt({
      cwd: "/home/user",
      tools,
      nativeToolCalling: false,
    });
    expect(result).toContain("<tools>");
    expect(result).toContain("<tool_call>");
    expect(result).toContain("Function calls MUST follow");
    expect(result).toContain("## Tool Guidelines");
  });

  it("includes cwd in the output", () => {
    const result = buildSystemPrompt({
      cwd: "/my/custom/working/dir",
      tools: [],
    });
    expect(result).toContain("Working directory: /my/custom/working/dir");
  });

  it("includes model name in the output", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      model: "qwen3.5-9b-q8",
    });
    expect(result).toContain("Model: qwen3.5-9b-q8");
  });

  it("uses 'default' when model is not specified", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
    });
    expect(result).toContain("Model: default");
  });

  it("includes 'Codebase Structure' section when repomap is provided", () => {
    const repomap = "src/\n  index.ts\n  utils.ts\npackage.json";
    const result = buildSystemPrompt({
      cwd: "/project",
      tools: [],
      repomap,
    });
    expect(result).toContain("## Codebase Structure");
    expect(result).toContain("src/");
    expect(result).toContain("index.ts");
  });

  it("does NOT include 'Codebase Structure' when repomap is absent", () => {
    const result = buildSystemPrompt({
      cwd: "/project",
      tools: [],
    });
    expect(result).not.toContain("## Codebase Structure");
  });

  it("includes session state text when provided", () => {
    const sessionState = "Previous context: user is debugging a Node.js app";
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      sessionState,
    });
    expect(result).toContain("Previous context: user is debugging a Node.js app");
  });

  it("includes SSH context when provided", () => {
    const sshContext =
      "Active SSH connections:\n- server1: 192.168.1.100 (connected)";
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      sshContext,
    });
    expect(result).toContain("Active SSH connections:");
    expect(result).toContain("server1: 192.168.1.100");
  });

  it("does NOT include user-supplied SSH context when sshContext is absent", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
    });
    // The Guidelines always mention SSH best-practices, but the dynamic
    // sshContext block (e.g. "Active SSH connections") should not appear.
    expect(result).not.toContain("Active SSH connections");
    expect(result).not.toContain("192.168.1.100");
  });

  it("includes CLI tool context when cliToolContext is provided", () => {
    const cliToolContext =
      "\n## API & MCP Tool Access (CLI Layer)\n\nYou can call external APIs.\n\n### Available API Profiles (ocli)\n- **gitea** (bearer) — https://gitea.example.com/api/v1";
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      cliToolContext,
    });
    expect(result).toContain("## API & MCP Tool Access (CLI Layer)");
    expect(result).toContain("gitea");
    expect(result).toContain("gitea.example.com");
  });

  it("does NOT include CLI tool section when cliToolContext is absent", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
    });
    expect(result).not.toContain("API & MCP Tool Access");
    expect(result).not.toContain("CLI Layer");
  });

  it("does NOT include CLI tool section when cliToolContext is empty string", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      cliToolContext: "",
    });
    expect(result).not.toContain("API & MCP Tool Access");
  });

  it("places CLI tool context after memory and before repomap", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      memoryContext: "User prefers tabs",
      cliToolContext: "\n## API & MCP Tool Access (CLI Layer)\n\nocli available",
      repomap: "src/index.ts",
    });
    const memIdx = result.indexOf("Known Context");
    const cliIdx = result.indexOf("API & MCP Tool Access");
    const repoIdx = result.indexOf("Codebase Structure");
    expect(memIdx).toBeGreaterThan(-1);
    expect(cliIdx).toBeGreaterThan(memIdx);
    expect(repoIdx).toBeGreaterThan(cliIdx);
  });

  it("injects Plan-First Workflow block when planMode=true", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      planMode: true,
    });
    expect(result).toContain("# Plan-First Workflow");
    expect(result).toContain("NEVER write code, create files, or run commands before a TODO.md is approved");
    expect(result).toContain("## Phase 1 — Analyze the Project");
    expect(result).toContain("## Phase 5 — Execute the Plan");
  });

  it("does NOT inject Plan-First Workflow block when planMode=false", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      planMode: false,
    });
    expect(result).not.toContain("# Plan-First Workflow");
    expect(result).not.toContain("TODO.md is approved");
  });

  it("does NOT inject Plan-First Workflow block when planMode is omitted", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
    });
    expect(result).not.toContain("# Plan-First Workflow");
  });

  it("planMode and systemPromptExtra both appear, planMode after extra", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      systemPromptExtra: "## Security\nThis session is authorized by admin.",
      planMode: true,
    });
    expect(result).toContain("## Security");
    expect(result).toContain("# Plan-First Workflow");
    expect(result.indexOf("## Security")).toBeLessThan(result.indexOf("# Plan-First Workflow"));
  });

  it("planMode block appears before taskPatterns", () => {
    const result = buildSystemPrompt({
      cwd: "/tmp",
      tools: [],
      planMode: true,
      taskPatterns: ["## Task Guide\n\nDo the thing."],
    });
    expect(result).toContain("# Plan-First Workflow");
    expect(result).toContain("## Task Guide");
    expect(result.indexOf("# Plan-First Workflow")).toBeLessThan(result.indexOf("## Task Guide"));
  });
});

describe("buildSystemPrompt — skill bodies", () => {
  const base = { cwd: "/tmp", tools: [], nativeToolCalling: true };

  it("injects ## Imported Skills block when skillBodies provided", () => {
    const out = buildSystemPrompt({
      ...base,
      skillBodies: ["### Skill: a (imported, not authoritative)\n\nA body"],
    });
    expect(out).toContain("## Imported Skills");
    expect(out).toMatch(/reference material|not authoritative|advisory/i);
    expect(out).toContain("A body");
  });

  it("omits block when skillBodies is empty or undefined", () => {
    expect(buildSystemPrompt({ ...base }).includes("## Imported Skills")).toBe(false);
    expect(buildSystemPrompt({ ...base, skillBodies: [] }).includes("## Imported Skills")).toBe(false);
  });

  it("injects both blocks when taskPatterns and skillBodies provided", () => {
    const out = buildSystemPrompt({
      ...base,
      taskPatterns: ["# Task Guide content"],
      skillBodies: ["### Skill: a\n\nskill body"],
    });
    expect(out).toContain("## Task Guide");
    expect(out).toContain("## Imported Skills");
    expect(out.indexOf("## Task Guide")).toBeLessThan(out.indexOf("## Imported Skills"));
  });
});
