import type { ChatMessage, ContentPart } from "../../types/chat";

/**
 * Strip base64 data URLs from ContentPart[] to avoid re-sending ~1.3MB per
 * image on every request.
 */
function stripDataUrls(parts: ContentPart[]): ContentPart[] {
  return parts.map((p) => {
    if (p.type === "image_url" && p.image_url.url.startsWith("data:")) {
      return { type: "text", text: "[Image was attached to this message]" };
    }
    return p;
  });
}

/** Serialize history for wire format — `ContentPart[]` messages become a JSON string. */
export function serializeHistory(history: ChatMessage[]) {
  return history.map((m) => ({
    role: m.role,
    content: Array.isArray(m.content) ? JSON.stringify(stripDataUrls(m.content)) : m.content,
    tool_calls: m.tool_calls,
    tool_call_id: m.tool_call_id,
  }));
}
