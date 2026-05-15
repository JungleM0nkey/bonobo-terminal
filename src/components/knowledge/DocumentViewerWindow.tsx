/**
 * Floating viewer for KB document content. Markdown files render through
 * StreamingMarkdown; other file types fall back to a read-only CodeMirror
 * view (or plain mono text when no language mode is available).
 */

import { useCallback, useMemo, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { EditorState } from "@codemirror/state";
import { ActionIcon, FloatingWindow, Tooltip } from "@bonobo/ui";
import { IconCheck, IconCopy, IconFileText } from "@tabler/icons-react";
import { StreamingMarkdown } from "../chat/messages/StreamingMarkdown";
import { PanelLoading } from "../shared/PanelLoading.js";
import { cmCombinedTheme, cmMinimap, useLanguageExtension } from "../../utils/codeMirrorViewer";
import { bottomLeftMinimizedAnchor } from "../../utils/floatingWindow.js";
import classes from "./DocumentViewerWindow.module.css";

const MARKDOWN_EXT = new Set(["md", "markdown", "mdown"]);

function extOf(filename: string): string {
  const idx = filename.lastIndexOf(".");
  if (idx < 0) return "";
  return filename.slice(idx + 1).toLowerCase();
}

interface Props {
  opened: boolean;
  filename: string;
  content: string | null;
  loading: boolean;
  onClose: () => void;
}

export function DocumentViewerWindow({ opened, filename, content, loading, onClose }: Props) {
  const [copied, setCopied] = useState(false);

  const ext = useMemo(() => extOf(filename), [filename]);
  const renderAsMarkdown = MARKDOWN_EXT.has(ext);
  const langExt = useLanguageExtension(ext);

  const handleCopy = useCallback(async () => {
    if (!content) return;
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [content]);

  if (!opened) return null;

  const titleIcon = <IconFileText size={13} stroke={1.5} color="var(--bonobo-color-cyan-4)" />;

  return (
    <FloatingWindow
      className="bonoboFloating"
      title={filename || "Document"}
      titleIcon={titleIcon}
      onClose={onClose}
      defaultWidth="min(720px, calc(100vw - 40px))"
      defaultHeight="min(540px, calc(100vh - 120px))"
      minimizedAnchor={bottomLeftMinimizedAnchor}
      headerExtras={
        <div className={classes.headerActions}>
          <Tooltip label="Copy" position="bottom" openDelay={600}>
            <ActionIcon
              variant="subtle"
              size="xs"
              color="gray"
              onClick={handleCopy}
              disabled={!content}
            >
              {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
            </ActionIcon>
          </Tooltip>
        </div>
      }
    >
      <div className={classes.body}>
        {loading ? (
          <PanelLoading variant="detail" minHeight={240} />
        ) : content === null ? null : renderAsMarkdown ? (
          <div className={classes.markdown}>
            <StreamingMarkdown content={content} isStreaming={false} />
          </div>
        ) : (
          <div className={classes.code}>
            <CodeMirror
              value={content}
              theme={cmCombinedTheme}
              extensions={[cmMinimap(), langExt ?? [], EditorState.readOnly.of(true)]}
              height="100%"
              basicSetup={{
                lineNumbers: true,
                foldGutter: true,
                bracketMatching: true,
                highlightActiveLine: false,
              }}
            />
          </div>
        )}
      </div>
    </FloatingWindow>
  );
}
