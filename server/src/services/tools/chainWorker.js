import { parentPort, workerData } from "worker_threads";

const pendingCalls = new Map();
let receivedListToolsResult;
let receivedBindingNames = [];

parentPort.on("message", (msg) => {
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

function callTool(name, args) {
  return new Promise((resolve, reject) => {
    const id = globalThis.crypto?.randomUUID?.() || Math.random().toString(36);
    pendingCalls.set(id, { resolve, reject });
    parentPort.postMessage({ type: "tool_call", id, name, args });
  });
}

const { code, timeoutMs } = workerData;

parentPort.postMessage({ type: "bindings_request" });

setTimeout(() => {
  try {
    const bindingWrappers = receivedBindingNames.length > 0
      ? receivedBindingNames.map((name) => `const ${name} = (...args) => callTool('${name}', args);`).join("\n")
      : "";

    const safeListToolsResult = (receivedListToolsResult || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const listToolsWrapper = receivedListToolsResult !== undefined
      ? `const listTools = () => "${safeListToolsResult}";`
      : "";

    const fnBody = `"use strict";
${listToolsWrapper}
${bindingWrappers}
${code}`;

    const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFn("callTool", fnBody);

    const result = fn(callTool);
    if (result instanceof Promise) {
      result
        .then((r) => {
          parentPort.postMessage({
            type: "result",
            result: r == null ? "" : String(r),
          });
        })
        .catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          parentPort.postMessage({ type: "error", error: message });
        });
    } else {
      parentPort.postMessage({
        type: "result",
        result: result == null ? "" : String(result),
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    parentPort.postMessage({ type: "error", error: message });
  }
}, 10);
