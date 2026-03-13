import { useEffect, useRef, useCallback } from "react";
import { useAppStore } from "../stores/appStore";
import { wsUrl, getAuthToken } from "../services/api";
import type { ToolCall } from "../types/tools";

export function useToolApproval(conversationId: string | null) {
  const wsRef = useRef<WebSocket | null>(null);
  const addPendingApproval = useAppStore((s) => s.addPendingApproval);
  const removePendingApproval = useAppStore((s) => s.removePendingApproval);
  const setSudoPrompt = useAppStore((s) => s.setSudoPrompt);

  useEffect(() => {
    if (!conversationId) return;

    const url = wsUrl(`/ws/approval/${conversationId}`);
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      const token = getAuthToken();
      if (token) {
        ws.send(JSON.stringify({ type: "auth", token }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);

        if (data.type === "tool:request") {
          const toolCall: ToolCall = {
            id: data.toolCall.id,
            name: data.toolCall.name,
            arguments: data.toolCall.arguments,
            riskTier: data.toolCall.riskTier,
          };

          addPendingApproval(toolCall, (approved) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: approved ? "tool:approve" : "tool:deny",
                  toolCallId: toolCall.id,
                })
              );
            }
            removePendingApproval(toolCall.id);
          });
        }

        if (data.type === "tool:result") {
          removePendingApproval(data.toolCallId);
        }

        if (data.type === "sudo:request" && data.requestId) {
          setSudoPrompt({
            requestId: data.requestId,
            command: data.command ?? "",
            resolve: (password: string | null) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    type: "sudo:response",
                    requestId: data.requestId,
                    password,
                  })
                );
              }
              setSudoPrompt(null);
            },
          });
        }
      } catch (e) {
        console.debug("[useToolApproval] malformed WS message:", e);
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [conversationId, addPendingApproval, removePendingApproval, setSudoPrompt]);

  const approve = useCallback(
    (toolCallId: string) => {
      const pending = useAppStore.getState().pendingApprovals.get(toolCallId);
      pending?.resolve(true);
    },
    []
  );

  const deny = useCallback(
    (toolCallId: string) => {
      const pending = useAppStore.getState().pendingApprovals.get(toolCallId);
      pending?.resolve(false);
    },
    []
  );

  return { approve, deny };
}
