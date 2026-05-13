import type { ToolCall, ToolResult } from "../../types/index.js";
import { needsApproval, getRiskTier } from "./toolRouter.js";
import { requestApproval, sendToolResult } from "../../ws/approvalHandler.js";
import { ptyManager } from "../ptyManager.js";
import { getSessionState } from "../sessionState.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { setActiveProfile } from "./cliToolLayer.js";
import { osc633Frames } from "../../utils/osc633.js";
import { llamaManager } from "../llama/index.js";
import { tryMcpTool } from "../mcp/mcpToolDispatch.js";
import { onToolExecuted } from "../stores/projectTracker.js";
import { extractChainPlan } from "./chainPlanExtractor.js";
import { inferSkillRiskOverride } from "../skills/skillScriptGate.js";
import { getSkillSubsystemAvailable, getSkillStore } from "../skills/skillBootstrap.js";
import { ALL_TOOL_DEFINITIONS } from "../../config/toolDefinitions.js";

// Tool implementation registry
type ToolHandler = (
  args: Record<string, unknown>,
  context: ToolContext
) => Promise<string>;

interface ToolContext {
  convId: string;
  cwd: string;
  /** The original tool-call id from the LLM. Tools that emit OSC 633 frames
   *  use this so the approval block (T;approval;<id>) and the executed tool
   *  block (T;tool;<id>) share an id, allowing the renderer to correlate
   *  them via `BlockOverlay.findById`. */
  toolCallId: string;
  /** Optional callback for long-running tools to report progress via SSE. */
  onProgress?: (status: string) => void;
  /** Optional SSE event passthrough for tools that need to emit structured
   *  events (e.g. `install_progress` from `install_model_for_hardware`).
   *  The caller in toolBatchExecutor wires this to `emitChatEvent(writeSSE, …)`.
   *  Phase C2 (2026-05-13). */
  emitSse?: (event: import("@bonobo/shared-schemas").ChatSseEvent) => void;
  /** Optional AbortSignal for cancellation of long-running tools. */
  signal?: AbortSignal;
  /** Path to a user-uploaded image file (from /chat/upload). */
  uploadedImagePath?: string;
}

const toolHandlers = new Map<string, ToolHandler>();

/**
 * Register a tool implementation.
 */
export function registerTool(name: string, handler: ToolHandler): void {
  toolHandlers.set(name, handler);
}

/** Return the names of all registered built-in tools. */
export function getRegisteredToolNames(): string[] {
  return Array.from(toolHandlers.keys());
}

/**
 * Execute a tool call with approval flow.
 *
 * 1. Check risk tier
 * 2. If read-only: auto-approve
 * 3. If write/execute: request approval via WebSocket
 * 4. Execute the tool
 * 5. Record action in session state
 * 6. Return result
 */
export async function executeTool(
  convId: string,
  toolCall: ToolCall,
  batchInfo?: { index: number; total: number },
  options?: {
    onProgress?: (status: string) => void;
    emitSse?: (event: import("@bonobo/shared-schemas").ChatSseEvent) => void;
    signal?: AbortSignal;
    skipApproval?: boolean;
    uploadedImagePath?: string;
  },
): Promise<ToolResult> {
  const handler = toolHandlers.get(toolCall.name);

  if (!handler) {
    // Check if this is a dynamically discovered MCP tool
    const mcpResult = await tryMcpTool(convId, toolCall);
    if (mcpResult) return mcpResult;

    return {
      toolCallId: toolCall.id,
      content: `Unknown tool: ${toolCall.name}`,
      status: "error",
    };
  }

  // Skill script gate: commands that reference an imported skill's dir get special treatment.
  // Must run before commandRisk eval so the gate can force or hard-reject the tier.
  // Only applies to shell-executing tools (exec_command, exec_script).
  const isShellExecTool = toolCall.name === "exec_command" || toolCall.name === "exec_script";
  let skillGateOverrideTier: "execute" | null = null;
  if (isShellExecTool && getSkillSubsystemAvailable()) {
    const sessionForGate = getSessionState(convId);
    const importedSkills = await getSkillStore().listImported();
    const gateCmd = String(
      toolCall.arguments.command ?? toolCall.arguments.cmd ??
      (Array.isArray(toolCall.arguments.commands) ? (toolCall.arguments.commands as unknown[]).join("\n") : "") ?? ""
    );
    const gateOverride = await inferSkillRiskOverride({
      command: gateCmd,
      cwd: sessionForGate.cwd,
      importedSkills,
    });
    if (gateOverride?.tier === "reject") {
      const result: ToolResult = {
        toolCallId: toolCall.id,
        content: `Tool call blocked by skill policy: ${gateOverride.reason}`,
        status: "error",
      };
      sendToolResult(convId, result);
      return result;
    }
    if (gateOverride?.tier === "execute") {
      // Force execute tier — overrides safe-command heuristics that might downgrade to "read".
      skillGateOverrideTier = "execute";
    }
  }

  // Check if approval is needed (pass args for safe-command / destructive detection)
  if (!options?.skipApproval && (skillGateOverrideTier === "execute" || needsApproval(toolCall.name, toolCall.arguments))) {
    const riskTier = skillGateOverrideTier ?? getRiskTier(toolCall.name, toolCall.arguments);
    const isShellTool = ["exec_command", "bash", "execute_command", "run_command"].includes(toolCall.name);
    const shellCmd = isShellTool ? String(toolCall.arguments.command ?? toolCall.arguments.cmd ?? "") : "";

    // Mark approval-pending in the block ring (no visible decorators — the
    // terminal renderer can choose how to display the OSC 633 T frame).
    if (isShellTool && shellCmd) {
      ptyManager.writeOutput(
        convId,
        osc633Frames.approvalPending(toolCall.id, toolCall.name, shellCmd),
      );
    }

    // Inject pre-flight plan onto toolCall.arguments for exec_tool_chain so
    // requestApprovalBoolean (via requestApproval in Task 6) can forward _plan
    // and _dynamicWarning as top-level fields on the WS approval payload.
    if (toolCall.name === "exec_tool_chain" && typeof toolCall.arguments.code === "string") {
      const plan = extractChainPlan(toolCall.arguments.code);
      (toolCall.arguments as Record<string, unknown>)._plan = plan.calls;
      if (plan.dynamicWarning) {
        (toolCall.arguments as Record<string, unknown>)._dynamicWarning = plan.dynamicWarning;
      }
    }

    // Send health monitor heartbeats during the approval wait to prevent
    // false-positive "inference stuck" restarts. The stall detector fires
    // after 30s of silence; approval timeout is 60s.
    const heartbeat = setInterval(() => llamaManager.markChunkReceived(), 10_000);
    let approved: boolean;
    try {
      const def = ALL_TOOL_DEFINITIONS.find((d) => d.name === toolCall.name);
      const decision = await requestApproval(convId, toolCall, riskTier, batchInfo, {
        displayName: def?.title,
      });
      approved =
        decision === "approve" ||
        decision === "approve-all-remaining" ||
        decision === "approve-all-turn";
    } finally {
      clearInterval(heartbeat);
    }

    if (!approved) {
      // Mutate the approval block to denied — no visible chrome.
      if (isShellTool && shellCmd) {
        ptyManager.writeOutput(convId, osc633Frames.approvalUpdate(toolCall.id, "denied"));
      }
      const result: ToolResult = {
        toolCallId: toolCall.id,
        content: `The user declined this ${toolCall.name} call. The call is NOT permanently blocked — you may ask the user why, propose a different approach, or skip this step. Do not abandon the task.`,
        status: "denied",
      };
      sendToolResult(convId, result);
      return result;
    }

    // Mutate the approval block to granted; the tool handler will then emit
    // its own T;tool;<callId>;... block for the actual execution.
    if (isShellTool && shellCmd) {
      ptyManager.writeOutput(convId, osc633Frames.approvalUpdate(toolCall.id, "granted"));
    }
  }

  // Track ocli profile switches so subsequent calls see the updated
  // active profile for read-only auto-approval.
  if (toolCall.name === "exec_command") {
    const cmdStr = String(toolCall.arguments.command ?? toolCall.arguments.cmd ?? "");
    const useMatch = cmdStr.match(/^\s*ocli\s+use\s+([a-zA-Z0-9_-]+)\s*$/);
    if (useMatch) {
      setActiveProfile(useMatch[1]);
    }
  }

  // Strip plan fields before the handler runs so exec_tool_chain sees only
  // the original {code, description} args. These fields were injected above
  // for the approval WS payload; the chain handler must not receive them.
  if (toolCall.name === "exec_tool_chain") {
    delete (toolCall.arguments as Record<string, unknown>)._plan;
    delete (toolCall.arguments as Record<string, unknown>)._dynamicWarning;
  }

  // Execute the tool
  const session = getSessionState(convId);
  const context: ToolContext = {
    convId,
    cwd: session.cwd,
    toolCallId: toolCall.id,
    onProgress: options?.onProgress,
    emitSse: options?.emitSse,
    signal: options?.signal,
    uploadedImagePath: options?.uploadedImagePath,
  };

  try {
    const output = await handler(toolCall.arguments, context);

    const result: ToolResult = {
      toolCallId: toolCall.id,
      content: output,
      status: "success",
    };

    // Record in session state (redact sensitive fields)
    const safeArgs = toolCall.name === "ssh_connect" && toolCall.arguments?.password
      ? { ...toolCall.arguments, password: "[redacted]" }
      : toolCall.arguments;
    session.recordAction(toolCall.name, safeArgs, output);

    // Auto-detect projects from artifact-generating tools
    onToolExecuted({ toolName: toolCall.name, args: toolCall.arguments, result: output, convId, cwd: context.cwd, timestamp: Date.now(), projectId: session.getProjectId() }).catch(() => {});

    sendToolResult(convId, result);
    return result;
  } catch (err) {
    const errorMsg = getErrorMessage(err);

    const result: ToolResult = {
      toolCallId: toolCall.id,
      content: `Error executing ${toolCall.name}: ${errorMsg}`,
      status: "error",
    };

    const safeArgsErr = toolCall.name === "ssh_connect" && toolCall.arguments?.password
      ? { ...toolCall.arguments, password: "[redacted]" }
      : toolCall.arguments;
    session.recordAction(
      toolCall.name,
      safeArgsErr,
      errorMsg,
      1
    );

    sendToolResult(convId, result);
    return result;
  }
}

