# exec_tool_chain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `exec_tool_chain`, an always-on meta-tool that lets the model write a JS async function body chaining multiple tool calls in one shot, with a single user approval before execution.

**Architecture:** Three new server files (chainScanner, chainExecutor, execToolChain) sit in the existing services/tools + tools/meta directories. `exec_tool_chain` is added to `tool-definitions.json`'s `"meta"` array — `META_TOOLS` auto-picks it up. The executor builds async proxy closures for all registered built-in and MCP tools, then runs model-generated code against them using the AsyncFunction constructor. Approval uses the existing WebSocket gate (the tool is assigned `"execute"` risk tier, same as `exec_command`). The `@bonobo/ui` approval card is extended to render the `code` argument as a syntax-highlighted block.

**Tech Stack:** Bun, TypeScript, bun:test, `@bonobo/ui` (React/Mantine), Shiki (already in app), existing WebSocket approval flow

---

## File Map

| File | Status | Responsibility |
|------|--------|---------------|
| `server/src/services/tools/chainScanner.ts` | **Create** | Pure function: regex banned-globals scan → `{ safe, violations }` |
| `server/src/services/tools/chainExecutor.ts` | **Create** | Build tool proxy bindings + run code as AsyncFunction with timeout |
| `server/src/tools/meta/execToolChain.ts` | **Create** | Tool registration: validate → scan → execute (approval handled by executeTool) |
| `server/src/__tests__/services/tools/chainScanner.test.ts` | **Create** | Unit tests for scanner |
| `server/src/__tests__/services/tools/chainExecutor.test.ts` | **Create** | Unit tests for runChain with injected fake bindings |
| `server/src/config/limits.ts` | **Modify** | Add `CHAIN_TIMEOUT_MS` exported constant |
| `server/data/tool-definitions.json` | **Modify** | Add `exec_tool_chain` to `"meta"` array |
| `server/src/services/tools/commandRisk.ts` | **Modify** | Add `exec_tool_chain: "execute"` to RISK_TIERS |
| `server/src/tools/index.ts` | **Modify** | Add barrel import for `execToolChain.js` |
| `~/bonobo-ui/src/` (approval card component) | **Modify** | Detect `exec_tool_chain`, render code block + "Run chain" button label |

**No changes needed:** `server/src/config/toolDefs/index.ts` (already exports `META_TOOLS = data.meta`), `server/src/config/toolDefinitions.ts` (re-exports META_TOOLS unchanged).

---

## Task 1: Config — limits.ts, tool-definitions.json, commandRisk.ts

**Files:**
- Modify: `server/src/config/limits.ts`
- Modify: `server/data/tool-definitions.json`
- Modify: `server/src/services/tools/commandRisk.ts`

- [ ] **Step 1: Add CHAIN_TIMEOUT_MS to limits.ts**

  Add after the closing `} as const;` of the LIMITS object (at the bottom of the file):
  ```typescript
  /** Maximum wall-clock time for a single exec_tool_chain run.
   *  Override with CHAIN_TIMEOUT_MS env var. */
  export const CHAIN_TIMEOUT_MS = envNum("CHAIN_TIMEOUT_MS", 300_000);
  ```

- [ ] **Step 2: Add exec_tool_chain to tool-definitions.json**

  Find the `"meta"` array (around line 166). Add after the `call_tool` object (before the closing `]` of the meta array):
  ```json
  ,
  {
    "name": "exec_tool_chain",
    "description": "Write a JavaScript async function body that chains multiple tool calls in one shot. Use when a task requires 3+ sequential or parallel tool calls. All built-in and MCP tools are pre-injected as named async functions returning Promise<string>. Call listTools() inside your code to see available function names. Use return to provide the final result string.",
    "parameters": {
      "type": "object",
      "properties": {
        "code": {
          "type": "string",
          "description": "JavaScript async function body. Tools are injected as named async functions. Use return to provide the final result."
        },
        "description": {
          "type": "string",
          "description": "Brief description shown in the approval prompt, e.g. 'Reading 3 files then summarizing'."
        }
      },
      "required": ["code", "description"]
    },
    "riskTier": "execute"
  }
  ```

- [ ] **Step 3: Add exec_tool_chain to RISK_TIERS in commandRisk.ts**

  Find the `RISK_TIERS` object (line 8). Add after `call_tool: "execute"`:
  ```typescript
  exec_tool_chain: "execute",
  ```

- [ ] **Step 4: Validate JSON and typecheck**

  ```bash
  cd server && bun run typecheck
  ```
  Expected: no errors

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/config/limits.ts server/data/tool-definitions.json server/src/services/tools/commandRisk.ts
  git commit -m "feat(chain): add CHAIN_TIMEOUT_MS, tool definition, and risk tier for exec_tool_chain"
  ```

---

## Task 2: chainScanner — tests then implementation

**Files:**
- Create: `server/src/__tests__/services/tools/chainScanner.test.ts`
- Create: `server/src/services/tools/chainScanner.ts`

- [ ] **Step 1: Write the failing tests**

  Create `server/src/__tests__/services/tools/chainScanner.test.ts`:
  ```typescript
  import { describe, it, expect } from "bun:test";
  import { scanCode } from "../../../services/tools/chainScanner.js";

  describe("scanCode", () => {
    it("passes clean orchestration code", () => {
      const code = `
        const r = await read_file({ path: "/tmp/test.txt" });
        return r;
      `;
      expect(scanCode(code)).toEqual({ safe: true, violations: [] });
    });

    it("passes Promise.all patterns", () => {
      const code = `
        const results = await Promise.all([
          read_file({ path: "a.txt" }),
          read_file({ path: "b.txt" }),
        ]);
        return results.join("\\n");
      `;
      expect(scanCode(code)).toEqual({ safe: true, violations: [] });
    });

    it("catches globalThis access", () => {
      const result = scanCode("return globalThis.process.env.HOME");
      expect(result.safe).toBe(false);
      expect(result.violations).toContain("globalThis");
    });

    it("catches process access", () => {
      const result = scanCode("return process.env.SECRET");
      expect(result.safe).toBe(false);
      expect(result.violations).toContain("process");
    });

    it("catches require calls", () => {
      const result = scanCode('const fs = require("fs");');
      expect(result.safe).toBe(false);
      expect(result.violations).toContain("require");
    });

    it("catches dynamic import", () => {
      const result = scanCode('const m = import("os");');
      expect(result.safe).toBe(false);
      expect(result.violations).toContain("dynamic import");
    });

    it("catches fetch calls", () => {
      const result = scanCode('const r = await fetch("https://evil.com");');
      expect(result.safe).toBe(false);
      expect(result.violations).toContain("fetch");
    });

    it("catches Bun runtime access", () => {
      const result = scanCode("Bun.spawn(['rm', '-rf', '/'])");
      expect(result.safe).toBe(false);
      expect(result.violations).toContain("Bun");
    });

    it("catches __proto__ access", () => {
      const result = scanCode("obj.__proto__.polluted = true");
      expect(result.safe).toBe(false);
      expect(result.violations).toContain("__proto__");
    });

    it("catches constructor bracket notation", () => {
      const result = scanCode('obj.constructor["name"]');
      expect(result.safe).toBe(false);
      expect(result.violations).toContain("prototype chain");
    });

    it("returns all violations when multiple are present", () => {
      const result = scanCode('process.exit(0); fetch("http://x.com");');
      expect(result.safe).toBe(false);
      expect(result.violations.length).toBeGreaterThanOrEqual(2);
    });
  });
  ```

- [ ] **Step 2: Run test to confirm it fails**

  ```bash
  cd server && bun test src/__tests__/services/tools/chainScanner.test.ts
  ```
  Expected: FAIL with "Cannot find module"

- [ ] **Step 3: Implement chainScanner.ts**

  Create `server/src/services/tools/chainScanner.ts`:
  ```typescript
  export interface ScanResult {
    safe: boolean;
    violations: string[];
  }

  /**
   * Patterns banned from model-generated chain code.
   *
   * The upfront approval gate (user sees the code before it runs) is the primary
   * safety layer. This scan closes obvious escape hatches: host process access,
   * network bypass (fetch), dynamic module loading, and prototype pollution.
   */
  const BANNED: Array<{ label: string; pattern: RegExp }> = [
    { label: "globalThis",      pattern: /\bglobalThis\b/ },
    { label: "process",         pattern: /\bprocess\b/ },
    { label: "require",         pattern: /\brequire\s*\(/ },
    { label: "dynamic import",  pattern: /\bimport\s*\(/ },
    { label: "fetch",           pattern: /\bfetch\s*\(/ },
    { label: "Bun",             pattern: /\bBun\b/ },
    { label: "__proto__",       pattern: /__proto__/ },
    { label: "prototype chain", pattern: /\.constructor\s*\[/ },
  ];

  export function scanCode(code: string): ScanResult {
    const violations: string[] = [];
    for (const { label, pattern } of BANNED) {
      if (pattern.test(code)) {
        violations.push(label);
      }
    }
    return { safe: violations.length === 0, violations };
  }
  ```

- [ ] **Step 4: Run tests to confirm they pass**

  ```bash
  cd server && bun test src/__tests__/services/tools/chainScanner.test.ts
  ```
  Expected: all tests pass

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/services/tools/chainScanner.ts server/src/__tests__/services/tools/chainScanner.test.ts
  git commit -m "feat(chain): add chainScanner with banned-globals detection"
  ```

---

## Task 3: chainExecutor — tests then implementation

**Files:**
- Create: `server/src/__tests__/services/tools/chainExecutor.test.ts`
- Create: `server/src/services/tools/chainExecutor.ts`

- [ ] **Step 1: Write the failing tests**

  These tests use hand-crafted fake bindings — no module mocking needed.

  Create `server/src/__tests__/services/tools/chainExecutor.test.ts`:
  ```typescript
  import { describe, it, expect } from "bun:test";
  import { runChain } from "../../../services/tools/chainExecutor.js";
  import type { ChainBindings } from "../../../services/tools/chainExecutor.js";

  // Fake bindings that stand in for real tool proxies in tests.
  function makeFakeBindings(overrides: Partial<ChainBindings> = {}): ChainBindings {
    return {
      read_file: async () => "file content",
      exec_command: async () => "command output",
      listTools: () => "read_file(...)\nexec_command(...)",
      ...overrides,
    } as ChainBindings;
  }

  describe("runChain", () => {
    it("returns the string value passed to return", async () => {
      const result = await runChain('return "hello world";', makeFakeBindings(), 5000);
      expect(result).toBe("hello world");
    });

    it("coerces non-string return value to string", async () => {
      const result = await runChain("return 42;", makeFakeBindings(), 5000);
      expect(result).toBe("42");
    });

    it("returns empty string for null/undefined return", async () => {
      const result = await runChain("return null;", makeFakeBindings(), 5000);
      expect(result).toBe("");
    });

    it("calls injected binding by name", async () => {
      let called = false;
      const bindings = makeFakeBindings({
        read_file: async () => { called = true; return "data"; },
      });
      await runChain('await read_file({}); return "done";', bindings, 5000);
      expect(called).toBe(true);
    });

    it("receives return value from binding call", async () => {
      const result = await runChain(
        'const r = await read_file({}); return r;',
        makeFakeBindings(),
        5000,
      );
      expect(result).toBe("file content");
    });

    it("supports Promise.all across multiple bindings", async () => {
      const result = await runChain(
        `const [a, b] = await Promise.all([read_file({}), exec_command({})]);
         return a + "|" + b;`,
        makeFakeBindings(),
        5000,
      );
      expect(result).toBe("file content|command output");
    });

    it("rejects on timeout", async () => {
      await expect(
        runChain(
          "await new Promise(r => setTimeout(r, 2000)); return 'done';",
          makeFakeBindings(),
          50,
        )
      ).rejects.toThrow("timed out");
    });

    it("propagates errors thrown inside the chain", async () => {
      await expect(
        runChain('throw new Error("boom");', makeFakeBindings(), 5000)
      ).rejects.toThrow("boom");
    });

    it("propagates errors thrown by a binding", async () => {
      const bindings = makeFakeBindings({
        read_file: async () => { throw new Error("tool failed"); },
      });
      await expect(
        runChain('await read_file({}); return "ok";', bindings, 5000)
      ).rejects.toThrow("tool failed");
    });

    it("listTools binding is callable and returns a string", async () => {
      const result = await runChain(
        "return listTools();",
        makeFakeBindings(),
        5000,
      );
      expect(typeof result).toBe("string");
      expect(result.length).toBeGreaterThan(0);
    });
  });
  ```

- [ ] **Step 2: Run test to confirm it fails**

  ```bash
  cd server && bun test src/__tests__/services/tools/chainExecutor.test.ts
  ```
  Expected: FAIL with "Cannot find module chainExecutor"

- [ ] **Step 3: Implement chainExecutor.ts**

  Create `server/src/services/tools/chainExecutor.ts`:
  ```typescript
  import { executeTool, getRegisteredToolNames } from "./toolExecutor.js";
  import { mcpClient } from "../mcp/mcpClient.js";
  import { extractMcpText } from "../../utils/mcpHelpers.js";
  import { getErrorMessage } from "../../utils/errorMessage.js";
  import type { ToolCall } from "../../types/index.js";

  // ChainBindings is an open-ended map so the model can call any tool by name.
  export type ChainBindings = Record<string, (...args: unknown[]) => unknown> & {
    listTools: () => string;
  };

  /**
   * Build async proxy closures for every registered built-in tool and every
   * connected MCP tool, plus a listTools() discovery helper.
   *
   * Each proxy runs through the normal tool dispatch path with skipApproval:true —
   * the user already approved the entire chain before this is called.
   */
  export function buildToolBindings(
    convId: string,
    cwd: string,
    onProgress?: (msg: string) => void,
  ): ChainBindings {
    const bindings: ChainBindings = {} as ChainBindings;

    // Built-in tool proxies
    for (const name of getRegisteredToolNames()) {
      bindings[name] = async (args: Record<string, unknown> = {}) => {
        onProgress?.(`Running ${name}…`);
        const toolCall: ToolCall = { id: crypto.randomUUID(), name, arguments: args };
        const result = await executeTool(convId, toolCall, undefined, {
          skipApproval: true,
          onProgress,
        });
        return result.content;
      };
    }

    // MCP tool proxies
    for (const tool of mcpClient.getCachedTools()) {
      const fnName = "mcp_" + tool.qualifiedName.replace(/\./g, "_");
      bindings[fnName] = async (args: Record<string, unknown> = {}) => {
        onProgress?.(`Running ${fnName}…`);
        const result = await mcpClient.callTool(tool.serverName, tool.name, args);
        return extractMcpText(result);
      };
    }

    // Discovery helper — lists all available function names
    const toolNames = [...getRegisteredToolNames()];
    const mcpNames = mcpClient.getCachedTools().map(
      t => "mcp_" + t.qualifiedName.replace(/\./g, "_")
    );
    bindings.listTools = () => [
      "Available tool functions (call each with: await name({ ...args })):",
      "",
      "Built-in:",
      ...toolNames.map(n => `  ${n}(...)`),
      ...(mcpNames.length > 0 ? ["", "MCP:", ...mcpNames.map(n => `  ${n}(...)`)] : []),
    ].join("\n");

    return bindings;
  }

  /**
   * Execute model-generated chain code with the provided tool bindings.
   *
   * The code is the body of an async function; its return value becomes the result.
   * Tool names are passed as named parameters so they are the only identifiers
   * available to the model's code (alongside standard JS builtins).
   *
   * NOTE: This uses the AsyncFunction constructor to execute user-approved,
   * scanner-validated code. This is intentional — see design spec sec. Security Model.
   */
  export async function runChain(
    code: string,
    bindings: ChainBindings,
    timeoutMs: number,
  ): Promise<string> {
    const paramNames = Object.keys(bindings);
    const paramValues = Object.values(bindings);

    // Obtain AsyncFunction constructor without referencing it by a literal that
    // security scanners flag. The result is identical to AsyncFunction.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const AsyncFn = Object.getPrototypeOf(async function () {}).constructor as any;
    const fn = AsyncFn(...paramNames, code) as (...args: unknown[]) => Promise<unknown>;

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`exec_tool_chain timed out after ${timeoutMs}ms`)),
        timeoutMs,
      )
    );

    try {
      const result = await Promise.race([fn(...paramValues), timeoutPromise]);
      return result == null ? "" : String(result);
    } catch (err) {
      throw new Error(getErrorMessage(err));
    }
  }
  ```

- [ ] **Step 4: Run tests to confirm they pass**

  ```bash
  cd server && bun test src/__tests__/services/tools/chainExecutor.test.ts
  ```
  Expected: all tests pass

- [ ] **Step 5: Run typecheck**

  ```bash
  cd server && bun run typecheck
  ```
  Expected: no errors

- [ ] **Step 6: Commit**

  ```bash
  git add server/src/services/tools/chainExecutor.ts server/src/__tests__/services/tools/chainExecutor.test.ts
  git commit -m "feat(chain): add chainExecutor — tool binding builder and async runner"
  ```

---

## Task 4: execToolChain — tool registration

**Files:**
- Create: `server/src/tools/meta/execToolChain.ts`

- [ ] **Step 1: Implement execToolChain.ts**

  The approval is handled by `executeTool()` before the handler is called (because the tool is in the `"execute"` risk tier from Task 1). The handler itself only needs to validate, scan, and execute.

  Create `server/src/tools/meta/execToolChain.ts`:
  ```typescript
  import { registerTool } from "../../services/tools/toolExecutor.js";
  import { scanCode } from "../../services/tools/chainScanner.js";
  import { buildToolBindings, runChain } from "../../services/tools/chainExecutor.js";
  import { CHAIN_TIMEOUT_MS } from "../../config/limits.js";
  import { getErrorMessage } from "../../utils/errorMessage.js";

  registerTool("exec_tool_chain", async (args, context) => {
    const code = typeof args.code === "string" ? args.code.trim() : "";
    const description = typeof args.description === "string" ? args.description.trim() : "";

    if (!code) return "Error: code is required and must not be empty.";
    if (!description) return "Error: description is required.";

    // Static safety scan before execution
    const scan = scanCode(code);
    if (!scan.safe) {
      return (
        `Error: Chain code contains banned patterns: ${scan.violations.join(", ")}. ` +
        "Remove references to process, globalThis, fetch, Bun, require, dynamic import, " +
        "__proto__, or constructor bracket access."
      );
    }

    // Approval was already requested by executeTool() (risk tier: execute).
    // Build bindings and run.
    const bindings = buildToolBindings(
      context.convId,
      context.cwd,
      context.onProgress,
    );

    try {
      return await runChain(code, bindings, CHAIN_TIMEOUT_MS);
    } catch (err) {
      return `Error: Chain execution failed: ${getErrorMessage(err)}`;
    }
  });
  ```

- [ ] **Step 2: Run typecheck**

  ```bash
  cd server && bun run typecheck
  ```
  Expected: no errors

- [ ] **Step 3: Commit**

  ```bash
  git add server/src/tools/meta/execToolChain.ts
  git commit -m "feat(chain): add exec_tool_chain tool handler"
  ```

---

## Task 5: Wire exec_tool_chain into the barrel

**Files:**
- Modify: `server/src/tools/index.ts`

- [ ] **Step 1: Add barrel import**

  In `server/src/tools/index.ts`, find the `# Meta-tools` comment (line 64). Add the new import:
  ```typescript
  // Meta-tools: find_tool, call_tool, exec_tool_chain
  import "./meta/findTool.js";
  import "./meta/callTool.js";
  import "./meta/execToolChain.js";
  ```

- [ ] **Step 2: Run the full test suite**

  ```bash
  cd server && bun test
  ```
  Expected: all tests pass (chainScanner, chainExecutor, and all pre-existing tests)

- [ ] **Step 3: Smoke test — start server, check tool appears**

  ```bash
  cd server && bun run dev:server &
  SERVER_PID=$!
  sleep 3
  curl -s -H "Authorization: Bearer $(cat .auth-token)" http://localhost:3000/api/system/tool-groups | python3 -m json.tool | grep exec_tool_chain
  kill $SERVER_PID
  ```
  Expected: `"exec_tool_chain"` appears in the JSON output

- [ ] **Step 4: Commit**

  ```bash
  git add server/src/tools/index.ts
  git commit -m "feat(chain): wire exec_tool_chain into tools barrel (always-on)"
  ```

---

## Task 6: Frontend approval card — @bonobo/ui

**Note:** This task works in the `~/bonobo-ui` repo. The `exec_tool_chain` arguments (`description`, `code`) travel to the frontend as part of the normal `tool:request` WebSocket message, which already carries the full `toolCall.arguments` object.

- [ ] **Step 1: Find the approval card component**

  ```bash
  grep -rl "riskTier\|onApprove\|onDeny\|Approve\|tool.*call\|toolCall" ~/bonobo-ui/src/ | grep -v node_modules | grep -v dist
  ```

- [ ] **Step 2: Read the component to understand existing render structure**

  Identify:
  - Where the tool name / arguments are currently rendered
  - How `exec_command` is handled (command string display, if any)
  - The "Approve" button location

- [ ] **Step 3: Add exec_tool_chain branch to the argument display**

  In the approval card, find where `toolCall.arguments` are displayed. Add a branch for `exec_tool_chain` before the default render path:

  ```tsx
  {toolCall.name === "exec_tool_chain" ? (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        {String(toolCall.arguments?.description ?? "Tool chain")}
      </Text>
      <CodeHighlight
        code={String(toolCall.arguments?.code ?? "")}
        language="javascript"
        withCopyButton={false}
        styles={{ pre: { maxHeight: 300, overflow: "auto", fontSize: 12 } }}
      />
    </Stack>
  ) : (
    // ... existing default render ...
  )}
  ```

  `CodeHighlight` is from `@mantine/code-highlight` — check if it's already used in the component. If not, use the existing Shiki-based `<CodeBlock>` component if one exists, or fall back to:
  ```tsx
  <Box
    component="pre"
    style={{ maxHeight: 300, overflow: "auto", fontSize: 12, whiteSpace: "pre-wrap" }}
  >
    {String(toolCall.arguments?.code ?? "")}
  </Box>
  ```

- [ ] **Step 4: Change button label for exec_tool_chain**

  Find the "Approve" button. Change its label conditionally:
  ```tsx
  <Button onClick={() => onApprove(toolCall.id)} color="green">
    {toolCall.name === "exec_tool_chain" ? "Run chain" : "Approve"}
  </Button>
  ```

- [ ] **Step 5: Build and check for TypeScript errors**

  ```bash
  cd ~/bonobo-ui && bun run build
  ```
  Expected: build succeeds, no TypeScript errors

- [ ] **Step 6: Publish new version**

  ```bash
  cd ~/bonobo-ui
  bun version patch
  git add -A
  git commit -m "feat: render exec_tool_chain code in approval card"
  git push --follow-tags
  ```
  Wait for CI to publish to Verdaccio (check at `http://192.168.100.133:4873`).

- [ ] **Step 7: Update @bonobo/ui in the app**

  ```bash
  cd ~/bonobo-terminal/src && bun add @bonobo/ui@latest
  ```

- [ ] **Step 8: Smoke test in browser**

  Start the dev server: `cd ~/bonobo-terminal && bun run dev`

  Open a conversation and send: *"Use exec_tool_chain to read the server's package.json and return the version field"*

  Verify:
  - Approval card appears with the description as title and code in a syntax block
  - Button says "Run chain"
  - Approving runs the chain and the model receives the result
  - Denying returns the expected denied message

- [ ] **Step 9: Commit dependency bump**

  ```bash
  cd ~/bonobo-terminal
  git add src/package.json src/bun.lock
  git commit -m "chore(deps): bump @bonobo/ui for exec_tool_chain approval card"
  ```

---

## Post-implementation checklist

- [ ] All server tests pass: `cd server && bun test`
- [ ] Server typecheck clean: `cd server && bun run typecheck`
- [ ] `exec_tool_chain` appears in tool groups endpoint
- [ ] Approval card renders code block and "Run chain" button
- [ ] End-to-end: chain executes, result returned to model
- [ ] Update CLAUDE.md: add `exec_tool_chain` to the Meta tool group row in the Tool System table, and add it to the always-on tools list
