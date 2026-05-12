/**
 * Derives the extended `<MemoryDetailPanel>` props (avatar slot, identity
 * name + subtitle, time, conversation title, generationMs, stepCount) from
 * the selected `MemoryGraphNode` plus the app-level stores. Kept separate
 * from `MemoryGraphView.tsx` so the view stays focused on Three.js wiring.
 */
import type { ReactNode } from "react";
import { UserAvatar } from "../shared/userAvatars/userAvatars.js";
import { ModelAvatar } from "../shared/ModelAvatar.js";
import type { ChatMessage, Conversation } from "../../types/chat";
import type { MemoryGraphNode } from "./memoryGraphData";

export interface DetailPanelExtras {
  avatar?: ReactNode;
  identityName?: string | null;
  identitySubtitle?: string | null;
  timeText?: string | null;
  conversationTitle?: string | null;
  generationMs?: number | null;
  stepCount?: number | null;
}

/** Compact "1 min ago" / "2h ago" / "3d ago" / "12 Mar 14:02". */
export function formatRelativeTime(ms: number | undefined | null): string | null {
  if (ms == null || !Number.isFinite(ms)) return null;
  const diffSec = Math.round((Date.now() - ms) / 1000);
  if (diffSec < 5) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.round(diffSec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 7) return `${day}d ago`;
  // Older: absolute short date.
  const d = new Date(ms);
  const datePart = d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const timePart = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${datePart} ${timePart}`;
}

/** Find the tool name for a tool-role message by walking back to the
 *  assistant message that issued the matching `tool_call_id`. */
function findToolName(messages: ChatMessage[], toolMsgIndex: number): string | null {
  const toolMsg = messages[toolMsgIndex];
  if (!toolMsg || toolMsg.role !== "tool" || !toolMsg.tool_call_id) return null;
  for (let i = toolMsgIndex - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant" || !m.tool_calls) continue;
    const call = m.tool_calls.find((c) => c.id === toolMsg.tool_call_id);
    if (call) return call.name;
  }
  return null;
}

/** Build per-role extras for the selected node. `null` short-circuit shape:
 *  caller falls through to the no-extras detail panel. */
export function buildDetailContext(
  node: MemoryGraphNode | null,
  conversation: Conversation | null,
  // Phase D2: messages are no longer stored on `Conversation`; pass them in
  // explicitly so the detail panel can still resolve messageIndex → message.
  messages: ChatMessage[],
  userName: string,
  userAvatarId: string,
): DetailPanelExtras {
  if (!node) return {};
  const msg =
    typeof node.messageIndex === "number"
      ? messages[node.messageIndex] ?? null
      : null;
  const baseTime = msg?.timestamp ?? node.timestamp;
  const timeText = formatRelativeTime(baseTime);
  const conversationTitle = conversation?.title ?? null;

  switch (node.type) {
    case "user": {
      return {
        avatar: <UserAvatar avatarId={userAvatarId} size={22} />,
        identityName: userName || "You",
        timeText,
        conversationTitle,
      };
    }
    case "assistant": {
      const modelLabel = msg?.model ?? null;
      const author = msg?.modelAvatarAuthor ?? null;
      return {
        avatar: (
          <ModelAvatar
            avatarAuthor={author}
            presetLabel={modelLabel ?? "Assistant"}
            size={22}
          />
        ),
        identityName: modelLabel || "Assistant",
        identitySubtitle: author,
        timeText,
        conversationTitle,
        generationMs: msg?.generationMs ?? null,
        stepCount: msg?.stepCount ?? null,
      };
    }
    case "tool": {
      const toolName =
        typeof node.messageIndex === "number" && messages
          ? findToolName(messages, node.messageIndex)
          : null;
      return {
        identityName: toolName ? `tool: ${toolName}` : "Tool result",
        timeText,
        conversationTitle,
      };
    }
    case "system": {
      return {
        identityName: "System prompt",
        timeText,
        conversationTitle,
      };
    }
    case "memory": {
      return {
        identityName: "Memory chunk",
        identitySubtitle: node.label.length > 60 ? null : node.label,
        // Memory chunks don't have a per-conversation timestamp the same way.
        timeText: null,
        conversationTitle,
      };
    }
    default:
      return { conversationTitle, timeText };
  }
}
