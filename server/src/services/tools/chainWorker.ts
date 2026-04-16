import { parentPort, workerData } from "node:worker_threads";

interface ToolCallMessage {
  type: "tool_call";
  id: string;
  name: string;
  args: Record<string, unknown>;
}

interface ToolResultMessage {
  type: "tool_result";
  id: string;
  result?: unknown;
  error?: string;
}

interface BindingsDataMessage {
  type: "bindings_data";
  listToolsResult?: string;
  names: string[];
}

interface WorkerData {
  code: string;
  timeoutMs: number;
}

const pendingCalls = new Map<
  string,
  { resolve: (v: unknown) => void; reject: (e: Error) => void }
>();

let receivedListToolsResult: string | undefined;
let receivedBindingNames: string[] = [];

parentPort!.on("message", (msg: ToolResultMessage | BindingsDataMessage) => {
  if (msg.type === "tool_result") {
    const handlers = pendingCalls.get(msg.id);
    if (handlers) {
      pendingCalls.delete(msg.id);
      if (msg.error) {
        handlers.reject(new Error(msg.error));
      } else {
        handlers.resolve(msg.result);
      }
    }
  } else if (msg.type === "bindings_data") {
    receivedListToolsResult = msg.listToolsResult;
    receivedBindingNames = msg.names;
  }
});

function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    pendingCalls.set(id, { resolve, reject });
    parentPort!.postMessage({ type: "tool_call", id, name, args } as ToolCallMessage);
  });
}

const { code } = workerData as WorkerData;

// Request bindings from main thread
parentPort!.postMessage({ type: "bindings_request" });

// Wait for binding names, then execute
setTimeout(() => {
  try {
    // Build function body that creates wrapper functions for each binding
    // and forwards to callTool via IPC
    const bindingWrappers = receivedBindingNames.length > 0
      ? receivedBindingNames.map((name) => `const ${name} = (...args) => callTool('${name}', args);`).join("\n")
      : "";

    // listTools is handled specially - it's a synchronous function that returns a string
    const safeListToolsResult = (receivedListToolsResult ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const listToolsWrapper = receivedListToolsResult !== undefined
      ? `const listTools = () => "${safeListToolsResult}";`
      : "";

    const fnBody = `"use strict";
${listToolsWrapper}
${bindingWrappers}
${code}`;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const AsyncFn = Object.getPrototypeOf(async function () {}).constructor as any;
    const fn = AsyncFn("callTool", fnBody) as (callTool: (...args: unknown[]) => unknown) => Promise<unknown>;

    // @ts-ignore — callTool has correct signature at runtime
    const result = fn(callTool as (...args: unknown[]) => unknown);
    if (result instanceof Promise) {
      result
        .then((r) => {
          parentPort!.postMessage({
            type: "result",
            result: r == null ? "" : String(r),
          });
        })
        .catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          parentPort!.postMessage({ type: "error", error: message });
        });
    } else {
      parentPort!.postMessage({
        type: "result",
        result: result == null ? "" : String(result),
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    parentPort!.postMessage({ type: "error", error: message });
  }
}, 10);
