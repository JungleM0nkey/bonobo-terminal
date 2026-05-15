import { useMemo } from "react";
import { ToolCallInline as BaseToolCallInline, type ToolCallInlineProps, type InlineToolCall } from "@bonobo/ui";
import { useSettingsStore } from "../../../stores/settingsStore.js";

type AppToolCallInlineProps = Omit<ToolCallInlineProps, "authToken">;

const HTML_EXTS = /\.(html?|svg|xml|xhtml)$/i;

/**
 * If the tool call writes or reads an HTML file at a known path, surface the
 * path on the tool-call wrapper so the StreamingMarkdown code-block observer
 * can hoist it onto an "Open in editor" button (see StreamingMarkdown.tsx).
 */
function toolPath(toolCall: InlineToolCall): string | null {
  const args = toolCall.arguments ?? {};
  const path = typeof args.path === "string" ? args.path : "";
  if (!path || !HTML_EXTS.test(path)) return null;
  if (toolCall.name === "write_file") return path;
  if (toolCall.name === "read_file" && toolCall.status === "done") return path;
  return null;
}

export function ToolCallInline(props: AppToolCallInlineProps) {
  const authToken = useSettingsStore((s) => s.authToken);
  const path = useMemo(() => toolPath(props.toolCall), [props.toolCall]);

  // Default tree-branch on for chat usage; callers can opt out via props.
  const treeBranch = props.treeBranch ?? true;
  const base = <BaseToolCallInline {...props} authToken={authToken} treeBranch={treeBranch} />;
  if (!path) return base;

  return <div data-tool-path={path}>{base}</div>;
}
