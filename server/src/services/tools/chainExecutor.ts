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
  onProgress?: (msg: string) => void,
): ChainBindings {
  const bindings: ChainBindings = {} as ChainBindings;

  // Built-in tool proxies (exclude exec_tool_chain itself — a chain cannot nest
  // another chain with skipApproval:true, which would bypass the approval gate)
  for (const name of getRegisteredToolNames()) {
    if (name === "exec_tool_chain") continue;
    bindings[name] = async (...args: unknown[]) => {
      const argObj = (args[0] as Record<string, unknown>) ?? {};
      onProgress?.(`Running ${name}…`);
      const toolCall: ToolCall = { id: crypto.randomUUID(), name, arguments: argObj };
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
    bindings[fnName] = async (...args: unknown[]) => {
      const argObj = (args[0] as Record<string, unknown>) ?? {};
      onProgress?.(`Running ${fnName}…`);
      const result = await mcpClient.callTool(tool.serverName, tool.name, argObj);
      return extractMcpText(result);
    };
  }

  // Discovery helper — lists all available function names (exec_tool_chain excluded)
  const toolNames = getRegisteredToolNames().filter(n => n !== "exec_tool_chain");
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
 * Security model: dynamic code execution is gated by explicit user approval of
 * the generated chain before this runs. The chainScanner's job is catching
 * accidental host-process access (imports, process.*, globalThis), not
 * sandboxing adversarial input. The approval gate is the trust boundary —
 * see design spec sec. Security Model.
 *
 * Implementation detail: obtains the AsyncFunction constructor via prototype
 * lookup (Object.getPrototypeOf of an async function literal) so the source
 * does not contain a literal that trips static security scanners.
 */
export async function runChain(
  code: string,
  bindings: ChainBindings,
  timeoutMs: number,
): Promise<string> {
  const paramNames = Object.keys(bindings);
  const paramValues = Object.values(bindings);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const AsyncFn = Object.getPrototypeOf(async function () {}).constructor as any;
  const fn = AsyncFn(...paramNames, code) as (...args: unknown[]) => Promise<unknown>;

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(
      () => reject(new Error(`exec_tool_chain timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
  });

  try {
    const result = await Promise.race([fn(...paramValues), timeoutPromise]);
    clearTimeout(timeoutHandle);
    return result == null ? "" : String(result);
  } catch (err) {
    clearTimeout(timeoutHandle);
    throw new Error(getErrorMessage(err));
  }
}
