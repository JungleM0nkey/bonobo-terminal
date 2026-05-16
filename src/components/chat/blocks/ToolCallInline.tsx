import { useMemo } from "react";
import { ToolCallInline as BaseToolCallInline, type ToolCallInlineProps, type InlineToolCall } from "@bonobo/ui";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { ChatInstallChip } from "./ChatInstallChip.js";

type AppToolCallInlineProps = Omit<ToolCallInlineProps, "authToken"> & {
  /** Conversation that owns the message containing this tool call. Required
   *  for the install-progress chip's run scoping; harmless when absent. */
  conversationId?: string;
};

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
  const { conversationId, ...rest } = props;
  const authToken = useSettingsStore((s) => s.authToken);
  const path = useMemo(() => toolPath(rest.toolCall), [rest.toolCall]);

  // Default tree-branch on for chat usage; callers can opt out via props.
  const treeBranch = rest.treeBranch ?? true;
  const base = <BaseToolCallInline {...rest} authToken={authToken} treeBranch={treeBranch} />;

  // For the install_model_for_hardware macro tool, surface live phase +
  // download progress beneath the tool-call pill. The chip subscribes to
  // useChatInstallRunsStore (fed by `install_progress` SSE events) and
  // filters by `conversationId` so a run from a different conversation
  // doesn't bleed into this chip.
  const showInstallChip =
    rest.toolCall.name === "install_model_for_hardware" && !!conversationId;

  if (!path && !showInstallChip) return base;

  return (
    <div data-tool-path={path ?? undefined}>
      {base}
      {showInstallChip && <ChatInstallChip conversationId={conversationId!} />}
    </div>
  );
}
