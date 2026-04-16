import { useMemo } from "react";
import { ToolCallInline as BaseToolCallInline, type ToolCallInlineProps, type InlineToolCall } from "@bonobo/ui";
import { IconEye } from "@tabler/icons-react";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import classes from "./ToolCallInline.module.css";

type AppToolCallInlineProps = Omit<ToolCallInlineProps, "authToken">;

const HTML_EXTS = /\.(html?|svg|xml|xhtml)$/i;

function sniffHtml(text: string): boolean {
  const head = text.trimStart().slice(0, 80).toLowerCase();
  return (
    head.startsWith("<!doctype html") ||
    head.startsWith("<html") ||
    head.startsWith("<svg") ||
    head.startsWith("<?xml")
  );
}

function extractHtmlPayload(toolCall: InlineToolCall): string | null {
  const args = toolCall.arguments ?? {};
  const path = typeof args.path === "string" ? args.path : "";

  if (toolCall.name === "write_file") {
    const content = typeof args.content === "string" ? args.content : "";
    if (!content) return null;
    return HTML_EXTS.test(path) || sniffHtml(content) ? content : null;
  }

  if (toolCall.name === "read_file" && toolCall.status === "done") {
    const result = typeof toolCall.result === "string" ? toolCall.result : "";
    if (!result) return null;
    return HTML_EXTS.test(path) ? result : null;
  }

  return null;
}

export function ToolCallInline(props: AppToolCallInlineProps) {
  const authToken = useSettingsStore((s) => s.authToken);
  const openHtmlPreview = useUIStore((s) => s.openHtmlPreview);
  const html = useMemo(() => extractHtmlPayload(props.toolCall), [props.toolCall]);

  const base = <BaseToolCallInline {...props} authToken={authToken} />;
  if (!html) return base;

  return (
    <div className={classes.root}>
      {base}
      <button
        type="button"
        className={classes.previewBtn}
        title="Open HTML in viewer"
        onClick={(e) => {
          e.stopPropagation();
          openHtmlPreview(html);
        }}
      >
        <IconEye size={13} />
      </button>
    </div>
  );
}
