/**
 * Floating code/preview window.
 * HTML mode: iframe preview on the right, togglable read-only code pane on
 * the left (split-pane, drag-to-resize). Non-HTML mode: code-only view.
 * Uses FloatingWindow from @bonobo/ui for window chrome.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { html as langHtml } from "@codemirror/lang-html";
import { json as langJson } from "@codemirror/lang-json";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { ActionIcon, Tooltip } from "@bonobo/ui";
import {
  IconBrandHtml5,
  IconBraces,
  IconCheck,
  IconCode,
  IconCopy,
  IconTrash,
} from "@tabler/icons-react";
import { FloatingWindow } from "@bonobo/ui";
import { useUIStore } from "../../../stores/uiStore.js";
import classes from "./HtmlPreviewWindow.module.css";
import utilClasses from "../../../styles/utilities.module.css";

const themeOverrides = EditorView.theme({
  "&": {
    fontSize: "12px",
    fontFamily: "var(--font-mono)",
    height: "100%",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-gutters": {
    borderRight: "1px solid var(--bonobo-color-border)",
    borderRadius: "0",
  },
});

const HTML_LANGS = new Set(["html", "xml", "svg", "xhtml"]);

function langExtension(language: string) {
  if (HTML_LANGS.has(language)) return langHtml();
  if (language === "json") return langJson();
  return [];
}

export function HtmlPreviewWindow() {
  const entry = useUIStore((s) => s.htmlPreviewContent);
  const close = useUIStore((s) => s.closeHtmlPreview);

  const isHtml = entry !== null && HTML_LANGS.has(entry.language);

  // Code pane: visible by default — both source + preview side-by-side, matching ProjectCodeEditor.
  const [codeVisible, setCodeVisible] = useState(true);
  const [codeWidth, setCodeWidth] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [wrapLines, setWrapLines] = useState(false);

  const bodyRef = useRef<HTMLDivElement>(null);
  const codePaneRef = useRef<HTMLDivElement>(null);
  const resizeRef = useRef<{ startX: number; origWidth: number; bodyWidth: number } | null>(null);

  // Reset on new entry. HTML shows both panes (code + preview); non-HTML is code-only.
  useEffect(() => {
    if (entry !== null) {
      setCodeVisible(true);
      setCodeWidth(null);
      setWrapLines(false);
    }
  }, [entry, isHtml]);

  const handleCopy = useCallback(async () => {
    if (!entry) return;
    await navigator.clipboard.writeText(entry.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [entry]);

  // Drag-to-resize: dragging the divider expands/shrinks the left code pane.
  const onDividerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const paneRect = codePaneRef.current?.getBoundingClientRect();
    const bodyRect = bodyRef.current?.getBoundingClientRect();
    if (!paneRect || !bodyRect) return;
    resizeRef.current = { startX: e.clientX, origWidth: paneRect.width, bodyWidth: bodyRect.width };
  }, []);

  const onDividerMove = useCallback((e: React.PointerEvent) => {
    if (!resizeRef.current) return;
    const dx = e.clientX - resizeRef.current.startX;
    const maxWidth = Math.max(200, resizeRef.current.bodyWidth - 200);
    const newWidth = Math.max(200, Math.min(maxWidth, resizeRef.current.origWidth + dx));
    setCodeWidth(newWidth);
  }, []);

  const onDividerUp = useCallback(() => {
    resizeRef.current = null;
  }, []);

  if (entry === null) return null;

  const { content, language, filename } = entry;

  const titleIcon =
    language === "json" ? (
      <IconBraces size={13} stroke={1.5} color="var(--bonobo-color-yellow-5)" />
    ) : (
      <IconBrandHtml5 size={13} stroke={1.5} color="var(--bonobo-color-orange-5)" />
    );
  const title = filename ?? (language === "json" ? "JSON viewer" : "HTML preview");

  return (
    <FloatingWindow
      title={title}
      titleIcon={titleIcon}
      initialPos={{ left: 240, top: 120 }}
      onClose={close}
      className={`bonoboFloating ${classes.windowOverrides}`}
      headerExtras={
        <div className={classes.headerActions}>
          <Tooltip label="Copy" position="bottom" openDelay={600}>
            <ActionIcon variant="subtle" size="xs" color="gray" onClick={handleCopy} className={utilClasses.fwBtn}>
              {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
            </ActionIcon>
          </Tooltip>
          {isHtml && (
            <Tooltip
              label={codeVisible ? "Hide code" : "Show code"}
              position="bottom"
              openDelay={600}
            >
              <ActionIcon
                variant="subtle"
                size="xs"
                color={codeVisible ? "teal" : "gray"}
                onClick={() => setCodeVisible((v) => !v)}
                className={utilClasses.fwBtn}
              >
                <IconCode size={12} />
              </ActionIcon>
            </Tooltip>
          )}
          <Tooltip label={wrapLines ? "No wrap" : "Wrap lines"} position="bottom" openDelay={600}>
            <ActionIcon
              variant="subtle"
              size="xs"
              color={wrapLines ? "teal" : "gray"}
              onClick={() => setWrapLines((v) => !v)}
              className={utilClasses.fwBtn}
            >
              <IconCode size={12} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Close" position="bottom" openDelay={600}>
            <ActionIcon variant="subtle" size="xs" color="red" onClick={close} className={utilClasses.fwBtn}>
              <IconTrash size={12} />
            </ActionIcon>
          </Tooltip>
        </div>
      }
    >
      <div ref={bodyRef} className={classes.body}>
        {isHtml ? (
          <>
            {codeVisible && (
              <>
                <div
                  ref={codePaneRef}
                  className={classes.codePane}
                  style={
                    codeWidth != null
                      ? { flex: `0 0 ${codeWidth}px`, maxWidth: "none" }
                      : undefined
                  }
                >
                  <CodeMirror
                    value={content}
                    theme={oneDark}
                    extensions={[themeOverrides, langExtension(language), EditorState.readOnly.of(true), wrapLines ? EditorView.lineWrapping : []]}
                    height="100%"
                    basicSetup={{
                      lineNumbers: true,
                      foldGutter: true,
                      bracketMatching: true,
                      highlightActiveLine: false,
                    }}
                  />
                </div>
                <div
                  className={classes.divider}
                  onPointerDown={onDividerDown}
                  onPointerMove={onDividerMove}
                  onPointerUp={onDividerUp}
                  onPointerCancel={onDividerUp}
                  title="Drag to resize"
                />
              </>
            )}
            <iframe
              key={content}
              className={classes.previewFrame}
              srcDoc={content}
              sandbox="allow-scripts"
              title="HTML preview"
            />
          </>
        ) : (
          <div className={classes.codeOnly}>
            <CodeMirror
              value={content}
              theme={oneDark}
              extensions={[themeOverrides, langExtension(language), EditorState.readOnly.of(true), wrapLines ? EditorView.lineWrapping : []]}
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
