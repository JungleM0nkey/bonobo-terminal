import type { ContentPart } from "../types/content";

/**
 * Extract plain text from message content (string, ContentPart[], or null/undefined).
 * Returns the concatenated text parts, or an empty string if no text is found.
 */
export function extractTextContent(content: string | ContentPart[] | null | undefined): string {
  if (content === null || content === undefined) return "";
  if (typeof content === "string") return content;
  return content
    .filter((p): p is { type: "text"; text: string } => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join("");
}
