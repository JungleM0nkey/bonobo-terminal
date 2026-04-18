/**
 * streamingArgExtractor.ts
 *
 * Extracts the in-flight value of an "authored content" tool call argument
 * from a partial accumulated buffer, so the frontend can render the
 * generated script/file/code as the model types it.
 *
 * Two modes:
 *  - "native": OpenAI-style tool_calls API. Buffer is a partial JSON string
 *    like `{"path":"/foo","content":"hello wo`.
 *  - "xml":    Qwen3.5-style <tool_call> XML. Buffer is the raw text inside
 *    a (possibly unclosed) <tool_call> block.
 *
 * Returns the first matching authored arg (content / script / code), or
 * null if no such arg has started yet, has been closed, or sits in a
 * half-escape boundary.
 */

export type StreamingArgMode = "native" | "xml";

export interface StreamingArgPreview {
  argName: "content" | "script" | "code";
  partial: string;
  /** Tool name (e.g. "write_file"). Set by the caller for native mode and
   *  by the XML extractor when it discovers a streaming-target <function=...>. */
  toolName: string;
}

export const STREAMING_TOOL_ARGS: Record<string, StreamingArgPreview["argName"]> = {
  write_file: "content",
  exec_script: "script",
  exec_tool_chain: "code",
};

// Anchor to a JSON object boundary (`{` or `,`) to avoid matching the same
// key name nested inside another string value (e.g. write_file content that
// happens to contain the literal text `"content":"..."`).
const NATIVE_ARG_RE =
  /[{,]\s*"(content|script|code)"\s*:\s*"((?:[^"\\]|\\[\s\S])*)$/;

function decodePartialJsonString(captured: string): string {
  try {
    return JSON.parse(`"${captured}"`) as string;
  } catch {
    return captured
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function extractNative(rawJson: string, toolName: string): StreamingArgPreview | null {
  const m = NATIVE_ARG_RE.exec(rawJson);
  if (!m) return null;
  const argName = m[1] as StreamingArgPreview["argName"];
  const captured = m[2];
  if (captured.endsWith("\\") && !captured.endsWith("\\\\")) return null;
  return { argName, partial: decodePartialJsonString(captured), toolName };
}

function extractXml(buffer: string): StreamingArgPreview | null {
  const funcMatch = buffer.match(/<function=([a-zA-Z][a-zA-Z0-9_-]*)>/);
  if (!funcMatch) return null;
  const fname = funcMatch[1];
  const argName = STREAMING_TOOL_ARGS[fname];
  if (!argName) return null;

  const openTag = `<parameter=${argName}>`;
  const startIdx = buffer.indexOf(openTag, funcMatch.index! + funcMatch[0].length);
  if (startIdx === -1) return null;

  const valueStart = startIdx + openTag.length;
  const closeIdx = buffer.indexOf("</parameter>", valueStart);
  let raw = closeIdx === -1
    ? buffer.slice(valueStart)
    : buffer.slice(valueStart, closeIdx);

  if (raw.startsWith("\n")) raw = raw.slice(1);
  if (closeIdx !== -1 && raw.endsWith("\n")) raw = raw.slice(0, -1);

  if (raw.length === 0) return null;
  return { argName, partial: raw, toolName: fname };
}

export function extractStreamingArgValue(
  raw: string,
  mode: StreamingArgMode,
  toolName?: string,
): StreamingArgPreview | null {
  if (!raw) return null;
  if (mode === "native") return extractNative(raw, toolName ?? "");
  return extractXml(raw);
}

