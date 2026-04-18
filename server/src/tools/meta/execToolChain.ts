import { registerTool } from "../../services/tools/toolExecutor.js";
import { scanCode } from "../../services/tools/chainScanner.js";
import { buildToolBindings, runChain, createChainState } from "../../services/tools/chainExecutor.js";
import { CHAIN_TIMEOUT_MS, MAX_CHAIN_CODE_BYTES } from "../../config/limits.js";
import { getErrorMessage } from "../../utils/errorMessage.js";

registerTool("exec_tool_chain", async (args, context) => {
  const code = typeof args.code === "string" ? args.code.trim() : "";
  const description = typeof args.description === "string" ? args.description.trim() : "";

  if (!code) return "Error: code is required and must not be empty.";
  if (!description) return "Error: description is required.";

  const codeBytes = new TextEncoder().encode(code).length;
  if (codeBytes > MAX_CHAIN_CODE_BYTES) {
    return `Error: Chain code exceeds ${MAX_CHAIN_CODE_BYTES} byte limit (${codeBytes} bytes).`;
  }

  const scan = scanCode(code);
  if (!scan.safe) {
    return (
      `Error: Chain code contains banned patterns: ${scan.violations.join(", ")}. ` +
      "Remove references to: process, globalThis, fetch, Bun, require, dynamic import, " +
      "__proto__, constructor, Function, eval, WebSocket, EventSource, XMLHttpRequest, " +
      "Generator, AsyncGenerator, or Unicode-escaped identifiers."
    );
  }

  const state = createChainState();
  const bindings = buildToolBindings(
    context.convId,
    state,
    context.onProgress,
  );

  try {
    const output = await runChain(context.convId, code, bindings, CHAIN_TIMEOUT_MS, state);
    if (typeof output === "string" && output.startsWith("__CHAIN_REJECTED__:")) {
      const tool = output.slice("__CHAIN_REJECTED__:".length);
      return `Error: Chain aborted — user rejected inner call to "${tool}".`;
    }
    return output;
  } catch (err) {
    return `Error: Chain execution failed: ${getErrorMessage(err)}`;
  }
});
