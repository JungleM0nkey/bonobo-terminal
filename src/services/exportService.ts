import { extractTextContent } from "@bonobo/ui";
import type { Conversation, ChatMessage } from "../types/chat";

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFilename(title: string): string {
  return title.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 50);
}

/** Export a single message as a markdown file. */
export function exportMessageAsMarkdown(text: string, role: string, timestamp: number) {
  const date = new Date(timestamp);
  const label = role === "user" ? "You" : "Assistant";
  const lines = [
    `# ${label}`,
    "",
    `*${date.toLocaleString()}*`,
    "",
    text,
    "",
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/markdown" });
  const dateStr = date.toISOString().slice(0, 10);
  downloadBlob(blob, `${label.toLowerCase()}-${dateStr}.md`);
}

export function exportAsJSON(conv: Conversation, messages: ChatMessage[]) {
  const data = {
    id: conv.id,
    title: conv.title,
    model: conv.model,
    createdAt: new Date(conv.createdAt).toISOString(),
    updatedAt: new Date(conv.updatedAt).toISOString(),
    messages: messages.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.thinking ? { thinking: m.thinking } : {}),
      ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
      ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
      timestamp: new Date(m.timestamp).toISOString(),
    })),
  };

  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  downloadBlob(blob, `${sanitizeFilename(conv.title)}.json`);
}

export function exportAsMarkdown(conv: Conversation, messages: ChatMessage[]) {
  const lines: string[] = [];

  lines.push(`# ${conv.title}`);
  lines.push("");
  lines.push(`**Model:** ${conv.model || "default"}`);
  lines.push(`**Created:** ${new Date(conv.createdAt).toLocaleString()}`);
  lines.push("");
  lines.push("---");
  lines.push("");

  for (const msg of messages) {
    const label =
      msg.role === "user"
        ? "**You**"
        : msg.role === "assistant"
          ? "**Assistant**"
          : msg.role === "tool"
            ? "**Tool**"
            : "**System**";

    lines.push(`### ${label}`);
    lines.push("");

    if (msg.thinking) {
      lines.push("<details>");
      lines.push("<summary>Thinking</summary>");
      lines.push("");
      lines.push(msg.thinking);
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }

    const textContent = extractTextContent(msg.content);
    if (textContent) {
      lines.push(textContent);
    } else {
      lines.push("*(no content)*");
    }
    lines.push("");
  }

  const blob = new Blob([lines.join("\n")], { type: "text/markdown" });
  downloadBlob(blob, `${sanitizeFilename(conv.title)}.md`);
}
