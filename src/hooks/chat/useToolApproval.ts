import { useEffect, useRef, useCallback } from "react";
import { useToolStore } from "../../stores/toolStore.js";
import { wsUrl, getAuthToken } from "../../services/api";
import type { ExtendedToolCall } from "../../types/tools";
import {
  ApprovalServerMessageSchema,
  type ApprovalClientMessage,
} from "@bonobo/shared-schemas";

function sendApprovalClientMessage(
  ws: WebSocket,
  message: ApprovalClientMessage,
): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(message));
}

export function useToolApproval(conversationId: string | null) {
  const wsRef = useRef<WebSocket | null>(null);
  const addPendingApproval = useToolStore((s) => s.addPendingApproval);
  const removePendingApproval = useToolStore((s) => s.removePendingApproval);
  const setSudoPrompt = useToolStore((s) => s.setSudoPrompt);

  useEffect(() => {
    if (!conversationId) return;

    // Cancelled flag handles React StrictMode double-invocation: if cleanup runs
    // before the WebSocket connects, we skip setting up handlers and close silently.
    let cancelled = false;

    const url = wsUrl(`/ws/approval/${conversationId}`);
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      if (cancelled) { ws.close(); return; }
      const token = getAuthToken();
      if (token) {
        sendApprovalClientMessage(ws, { type: "auth", token });
      }
    };

    ws.onerror = () => {
      // Suppress noisy console errors from StrictMode teardown
      if (cancelled) return;
    };

    ws.onmessage = (event) => {
      if (cancelled) return;
      let raw: unknown;
      try {
        raw = JSON.parse(event.data);
      } catch (e) {
        console.debug("[useToolApproval] non-JSON WS message:", e);
        return;
      }
      const parsed = ApprovalServerMessageSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn(
          JSON.stringify({
            event: "schema-drift",
            endpoint: "/ws/approval",
            direction: "ingress",
            issues: parsed.error.issues.slice(0, 3),
          }),
        );
        return;
      }
      const data = parsed.data;

      if (data.type === "tool:request") {
        const toolCall: ExtendedToolCall = {
          id: data.toolCall.id,
          name: data.toolCall.name,
          arguments: data.toolCall.arguments,
          riskTier: data.toolCall.riskTier as ExtendedToolCall["riskTier"],
          approvalIndex: data.approvalIndex,
          approvalTotal: data.approvalTotal,
          // Chain-approval extension fields (Task 13)
          plan: data.plan as ExtendedToolCall["plan"],
          dynamicWarning: data.dynamicWarning,
          chainContext: data.chainContext,
          allowApproveAllRemaining: data.allowApproveAllRemaining,
          allowApproveAllTurn: data.allowApproveAllTurn,
          // Human-friendly label from backend catalog (Task 6)
          displayName: data.toolCall.displayName,
        };

        addPendingApproval(toolCall, (type) => {
          sendApprovalClientMessage(ws, { type, toolCallId: toolCall.id });
          removePendingApproval(toolCall.id);
        });
        return;
      }

      if (data.type === "tool:result") {
        removePendingApproval(data.toolCallId);
        return;
      }

      if (data.type === "sudo:request") {
        setSudoPrompt({
          requestId: data.requestId,
          command: data.command ?? "",
          resolve: (password: string | null) => {
            sendApprovalClientMessage(ws, {
              type: "sudo:response",
              requestId: data.requestId,
              password,
            });
            setSudoPrompt(null);
          },
        });
        return;
      }

      const _exhaustive: never = data;
      void _exhaustive;
    };

    return () => {
      cancelled = true;
      setSudoPrompt(null);
      // Drain any orphaned pending approvals — auto-deny them so the backend
      // isn't left waiting for a response on a dead WebSocket.
      const pending = useToolStore.getState().pendingApprovals;
      for (const [, entry] of pending) {
        entry.resolve("tool:deny");
      }
      // Close WS regardless of readyState (spec allows closing CONNECTING sockets)
      ws.close();
      wsRef.current = null;
    };
  }, [conversationId, addPendingApproval, removePendingApproval, setSudoPrompt]);

  const approve = useCallback(
    (toolCallId: string) => {
      const pending = useToolStore.getState().pendingApprovals.get(toolCallId);
      pending?.resolve("tool:approve");
    },
    []
  );

  const deny = useCallback(
    (toolCallId: string) => {
      const pending = useToolStore.getState().pendingApprovals.get(toolCallId);
      pending?.resolve("tool:deny");
    },
    []
  );

  const approveAllRemaining = useCallback(
    (toolCallId: string) => {
      const pending = useToolStore.getState().pendingApprovals.get(toolCallId);
      pending?.resolve("tool:approve-all-remaining");
    },
    []
  );

  const approveAllTurn = useCallback(
    (toolCallId: string) => {
      const pending = useToolStore.getState().pendingApprovals.get(toolCallId);
      pending?.resolve("tool:approve-all-turn");
    },
    []
  );

  return { approve, deny, approveAllRemaining, approveAllTurn };
}
