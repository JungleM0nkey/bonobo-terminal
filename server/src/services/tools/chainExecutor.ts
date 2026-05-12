import { Worker } from "node:worker_threads";
import { join } from "path";
import { existsSync } from "fs";
import { executeTool, getRegisteredToolNames } from "./toolExecutor.js";
import { mcpClient } from "../mcp/mcpClient.js";
import { tryMcpTool } from "../mcp/mcpToolDispatch.js";
import { extractMcpText } from "../../utils/mcpHelpers.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { getRiskTier } from "./commandRisk.js";
import { requestApproval } from "../../ws/approvalHandler.js";
import type { ToolCall } from "../../types/index.js";
import { ALL_TOOL_DEFINITIONS } from "../../config/toolDefinitions.js";

// ChainBindings is an open-ended map so the model can call any tool by name.
export type ChainBindings = Record<string, (...args: unknown[]) => unknown> & {
  listTools: () => string;
};

export interface ChainState {
  chainId: string;
  approveAllRemaining: boolean;
  rejected: boolean;
  rejectedTool?: string;
  workerRef?: Worker;
}

export function createChainState(): ChainState {
  return {
    chainId: crypto.randomUUID(),
    approveAllRemaining: false,
    rejected: false,
  };
}

export class ApprovalRejectedError extends Error {
  constructor(public readonly toolName: string) {
    super(`User rejected inner call to ${toolName}`);
    this.name = "ApprovalRejectedError";
  }
}

/**
 * Build async proxy closures for every registered built-in tool and every
 * connected MCP tool, plus a listTools() discovery helper.
 *
 * Each proxy runs through the normal tool dispatch path with skipApproval:true —
 * the user already approved the entire chain before this is called.
 */
export function buildToolBindings(
  convId: string,
  state: ChainState,
  onProgress?: (msg: string) => void,
): ChainBindings {
  const bindings: ChainBindings = {} as ChainBindings;

  // Built-in tool proxies (exclude exec_tool_chain itself — a chain cannot nest
  // another chain with skipApproval:true, which would bypass the approval gate)
  for (const name of getRegisteredToolNames()) {
    if (name === "exec_tool_chain") continue;
    bindings[name] = async (...args: unknown[]) => {
      if (state.rejected) {
        throw new ApprovalRejectedError(state.rejectedTool ?? name);
      }
      const argObj = (args[0] as Record<string, unknown>) ?? {};
      const tier = getRiskTier(name, argObj);
      if (tier === "destructive") {
        throw new Error(
          `Tool "${name}" is not available in chains because it is classified as destructive-tier. ` +
          "Destructive operations (file deletion, forced overwrites, git force-push, etc.) " +
          "are blocked inside exec_tool_chain for safety.",
        );
      }
      // Per-call approval gate for non-read, non-destructive tiers.
      // read → auto-run (handled below). destructive → already blocked above.
      if (tier !== "read" && !state.approveAllRemaining) {
        const gateToolCall: ToolCall = { id: crypto.randomUUID(), name, arguments: argObj };
        const bindingDef = ALL_TOOL_DEFINITIONS.find((d) => d.name === name);
        const decision = await requestApproval(
          convId,
          gateToolCall,
          tier,
          undefined,
          {
            chainContext: { chainId: state.chainId, kind: "inner" },
            allowApproveAllRemaining: true,
            displayName: bindingDef?.title,
          },
        );
        if (decision === "reject") {
          state.rejected = true;
          state.rejectedTool = name;
          state.workerRef?.terminate();
          throw new ApprovalRejectedError(name);
        }
        if (decision === "approve-all-remaining" || decision === "approve-all-turn") {
          // `approve-all-turn` already latched the convId-scoped flag in
          // approvalHandler, but ALSO mark the chain's own state so the
          // chain doesn't re-enter the approval gate inside this same body.
          state.approveAllRemaining = true;
        }
      }
      onProgress?.(`Running ${name}…`);
      const toolCall: ToolCall = { id: crypto.randomUUID(), name, arguments: argObj };
      const result = await executeTool(convId, toolCall, undefined, {
        skipApproval: true,
        onProgress,
      });
      return result.content;
    };
  }

  // MCP tool proxies — built from the MCP client's cached tool list at chain start.
  // Known limitation: if an MCP server connects or disconnects after the chain begins,
  // its tools will not appear/disappear until the next chain invocation. This is an
  // operational non-issue since tool lists are stable during typical chain lifetimes.
  for (const tool of mcpClient.getCachedTools()) {
    const fnName = "mcp_" + tool.qualifiedName.replace(/\./g, "_");
    bindings[fnName] = async (...args: unknown[]) => {
      if (state.rejected) {
        throw new ApprovalRejectedError(state.rejectedTool ?? fnName);
      }
      const argObj = (args[0] as Record<string, unknown>) ?? {};
      const tier = getRiskTier(fnName, argObj);
      if (tier === "destructive") {
        throw new Error(
          `Tool "${fnName}" is not available in chains because it is classified as destructive-tier. ` +
          "Destructive operations are blocked inside exec_tool_chain for safety.",
        );
      }
      // Per-call approval gate for non-read, non-destructive tiers.
      // read → auto-run. destructive → already blocked above.
      // MCP tools with unknown tiers default to execute on both paths — see MCP_UNKNOWN_DEFAULT_TIER in commandRisk.ts.
      if (tier !== "read" && !state.approveAllRemaining) {
        const gateToolCall: ToolCall = { id: crypto.randomUUID(), name: fnName, arguments: argObj };
        const decision = await requestApproval(
          convId,
          gateToolCall,
          tier,
          undefined,
          {
            chainContext: { chainId: state.chainId, kind: "inner" },
            allowApproveAllRemaining: true,
          },
        );
        if (decision === "reject") {
          state.rejected = true;
          state.rejectedTool = fnName;
          state.workerRef?.terminate();
          throw new ApprovalRejectedError(fnName);
        }
        if (decision === "approve-all-remaining" || decision === "approve-all-turn") {
          // `approve-all-turn` already latched the convId-scoped flag in
          // approvalHandler, but ALSO mark the chain's own state so the
          // chain doesn't re-enter the approval gate inside this same body.
          state.approveAllRemaining = true;
        }
      }
      onProgress?.(`Running ${fnName}…`);
      const toolCall: ToolCall = { id: crypto.randomUUID(), name: fnName, arguments: argObj };
      const dispatchResult = await tryMcpTool(convId, toolCall, { skipApproval: true });
      if (dispatchResult) {
        return dispatchResult.content;
      }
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

const USE_WORKER = !!process.env.CHAIN_USE_WORKER;

export async function runChain(
  convId: string,
  code: string,
  bindings: ChainBindings,
  timeoutMs: number,
  state: ChainState,
): Promise<string> {
  if (USE_WORKER) {
    try {
      return await runChainWithWorker(convId, code, bindings, timeoutMs, state);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes("Failed to create worker") ||
        msg.includes("Unexpected EOF") ||
        msg.includes("Worker error") ||
        msg.includes("Worker exited with code")
      ) {
        return runChainMainThread(code, bindings, timeoutMs, state);
      }
      throw err;
    }
  }
  return runChainMainThread(code, bindings, timeoutMs, state);
}

async function runChainWithWorker(
  _convId: string,
  code: string,
  bindings: ChainBindings,
  timeoutMs: number,
  state: ChainState,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      const projectRoot = process.cwd();
      const possiblePaths = [
        join(projectRoot, "server", "src", "services", "tools", "chainWorker.js"),
        join(projectRoot, "src", "services", "tools", "chainWorker.js"),
      ];
      const workerPath = possiblePaths.find((p) => existsSync(p)) || possiblePaths[0];
      // @ts-ignore — Bun Worker supports type: 'module'
      worker = new Worker(workerPath, {
        type: "module",
        workerData: { code, timeoutMs },
      } as any);
      state.workerRef = worker;
    } catch (err) {
      throw new Error(`Failed to create worker: ${getErrorMessage(err)}`);
    }

    const timeoutHandle = setTimeout(() => {
      worker.terminate();
      if (state.rejected) {
        resolve(`__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`);
        return;
      }
      reject(new Error(`exec_tool_chain timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    // @ts-ignore — Bun Worker has .on() method
    worker.on("message", async (msg: { type: string; id?: string; name?: string; args?: unknown; result?: unknown; error?: string }) => {
      try {
        if (msg.type === "bindings_request") {
          const bindingNames = Object.keys(bindings).filter((k) => k !== "listTools");
          worker.postMessage({
            type: "bindings_data",
            listToolsResult: bindings.listTools(),
            names: bindingNames,
          });
        } else if (msg.type === "tool_call" && msg.id && msg.name) {
          const bindingFn = bindings[msg.name as keyof ChainBindings];
          if (bindingFn && typeof bindingFn === "function") {
            try {
              const result = await (bindingFn as (...args: unknown[]) => unknown)(msg.args as Record<string, unknown>);
              worker.postMessage({ type: "tool_result", id: msg.id, result });
            } catch (err) {
              worker.postMessage({
                type: "tool_result",
                id: msg.id,
                error: getErrorMessage(err),
              });
            }
          } else {
            worker.postMessage({
              type: "tool_result",
              id: msg.id,
              error: `Unknown tool: ${msg.name}`,
            });
          }
        } else if (msg.type === "result") {
          clearTimeout(timeoutHandle);
          worker.terminate();
          if (state.rejected) {
            resolve(`__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`);
          } else {
            resolve(msg.result as string);
          }
        } else if (msg.type === "error") {
          clearTimeout(timeoutHandle);
          worker.terminate();
          if (state.rejected) {
            resolve(`__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`);
          } else {
            reject(new Error(msg.error ?? "Unknown error from worker"));
          }
        }
      } catch (err) {
        clearTimeout(timeoutHandle);
        worker.terminate();
        reject(new Error(`Error handling worker message: ${getErrorMessage(err)}`));
      }
    });

    // @ts-ignore — Bun Worker has .on() method
    worker.on("error", (err: Error) => {
      clearTimeout(timeoutHandle);
      worker.terminate();
      reject(new Error(`Worker error: ${getErrorMessage(err)}`));
    });

    // @ts-ignore — Bun Worker has .on() method
    worker.on("exit", (code: number) => {
      clearTimeout(timeoutHandle);
      if (code !== 0) {
        reject(new Error(`Worker exited with code ${code}`));
      }
    });
  });
}

function runChainMainThread(
  code: string,
  bindings: ChainBindings,
  timeoutMs: number,
  state: ChainState,
): Promise<string> {
  const paramNames = Object.keys(bindings);
  const paramValues = Object.values(bindings);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const AsyncFn = Object.getPrototypeOf(async function () {}).constructor as any;
  const fn = AsyncFn(...paramNames, code) as (...args: unknown[]) => Promise<unknown>;

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<string>((resolve, reject) => {
    timeoutHandle = setTimeout(() => {
      if (state.rejected) {
        resolve(`__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`);
        return;
      }
      reject(new Error(`exec_tool_chain timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  return Promise.race([fn(...paramValues), timeoutPromise]).then(
    (result) => {
      clearTimeout(timeoutHandle);
      if (state.rejected) {
        return `__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`;
      }
      return result == null ? "" : String(result);
    },
    (err) => {
      clearTimeout(timeoutHandle);
      if (state.rejected) {
        return `__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`;
      }
      throw new Error(getErrorMessage(err));
    },
  );
}
