/**
 * Floating code editor for project files and scripts.
 * Uses FloatingWindow from @bonobo/ui for window chrome.
 * Lazy-loaded — CodeMirror only ships when a file is opened.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import { ActionIcon, Tooltip, notify } from "@bonobo/ui";
import { useUIStore } from "../../stores/uiStore";
import {
  IconDeviceFloppy,
  IconArrowBack,
  IconEye,
  IconPlayerPlay,
  IconTerminal2,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { getFileIcon, getFileExtension, getFileTypeColor, FloatingWindow } from "@bonobo/ui";
import classes from "./ProjectCodeEditor.module.css";
import utilClasses from "../../styles/utilities.module.css";

// ---------------------------------------------------------------------------
// Language extension loader — dynamic imports to avoid bundling all grammars
// ---------------------------------------------------------------------------

async function loadLanguageExtension(lang: string | null): Promise<Extension | null> {
  switch (lang) {
    case "javascript":
    case "jsx":
      return (await import("@codemirror/lang-javascript")).javascript({ jsx: true });
    case "typescript":
    case "tsx":
      return (await import("@codemirror/lang-javascript")).javascript({ jsx: true, typescript: true });
    case "python":
      return (await import("@codemirror/lang-python")).python();
    case "json":
      return (await import("@codemirror/lang-json")).json();
    case "yaml":
    case "yml":
      return (await import("@codemirror/lang-yaml")).yaml();
    case "markdown":
    case "md":
      return (await import("@codemirror/lang-markdown")).markdown();
    case "html":
      return (await import("@codemirror/lang-html")).html();
    case "css":
      return (await import("@codemirror/lang-css")).css();
    case "sql":
      return (await import("@codemirror/lang-sql")).sql();
    case "rust":
      return (await import("@codemirror/lang-rust")).rust();
    case "cpp":
    case "c":
      return (await import("@codemirror/lang-cpp")).cpp();
    default:
      return null;
  }
}

// Theme overrides to match the app's brutalist aesthetic
const themeOverrides = EditorView.theme({
  "&": {
    fontSize: "12px",
    fontFamily: "var(--font-mono)",
    height: "100%",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-gutters": {
    borderRight: "1px solid var(--bonobo-color-border)",
    borderRadius: "0",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "rgba(255, 255, 255, 0.04)",
  },
  ".cm-activeLine": {
    backgroundColor: "rgba(255, 255, 255, 0.02)",
  },
});

// CodeMirror's .cm-scroller cannot receive our <Scrollbar> React component or
// have `bonobo-scrollbar-thin` className attached reliably (StyleModule /
// attribute paths drop it), so we inject a head stylesheet that mirrors the
// @bonobo/ui thin variant 1:1.
const scrollbarCss = `
.cm-scroller {
  overflow: auto !important;
}
.cm-scroller::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
.cm-scroller::-webkit-scrollbar-track {
  background: transparent;
}
.cm-scroller::-webkit-scrollbar-thumb {
  background: light-dark(rgba(0, 0, 0, 0.18), rgba(255, 255, 255, 0.14));
  border-radius: 0;
  transition: background 150ms ease;
}
.cm-scroller::-webkit-scrollbar-thumb:hover {
  background: light-dark(rgba(0, 0, 0, 0.36), rgba(255, 255, 255, 0.32));
}
.cm-scroller::-webkit-scrollbar-corner {
  background: transparent;
}
`;

if (typeof document !== "undefined" && !document.getElementById("cm-scrollbar-style")) {
  const el = document.createElement("style");
  el.id = "cm-scrollbar-style";
  el.textContent = scrollbarCss;
  document.head.appendChild(el);
}

// ---------------------------------------------------------------------------
// ProjectCodeEditor
// ---------------------------------------------------------------------------

interface Props {
  title: string;
  content: string;
  language: string | null;
  onSave: (content: string) => Promise<void>;
  onClose: () => void;
  onDelete?: () => Promise<void>;
  onRun?: () => Promise<void> | void;
  running?: boolean;
  /** Script run output. When set, a side panel renders to the right of the editor. */
  output?: { output: string; exitCode: number } | null;
  /** Called when the user dismisses the output side panel. */
  onClearOutput?: () => void;
  /** `"live-write"` paints the editor as a read-only stream of model output;
   *  `"edit"` (default) is the normal interactive mode. */
  mode?: "edit" | "live-write";
  /** True while the model is actively writing — controls the status pill and
   *  the CodeMirror read-only flag. Ignored when `mode !== "live-write"`. */
  liveWriting?: boolean;
  /** Current byte length of the streaming buffer (for the header pill label). */
  liveByteCount?: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export function ProjectCodeEditor({
  title,
  content,
  language,
  onSave,
  onClose,
  onDelete,
  onRun,
  running,
  output,
  onClearOutput,
  mode = "edit",
  liveWriting = false,
  liveByteCount = 0,
}: Props) {
  const [value, setValue] = useState(content);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [langExt, setLangExt] = useState<Extension | null>(null);
  const initialContent = useRef(content);
  const cmRef = useRef<ReactCodeMirrorRef>(null);
  /** When the user has scrolled away from the doc end, suppress auto-scroll so
   *  the cursor doesn't fight them. Reset to true when the doc is replaced. */
  const liveAutoScrollRef = useRef(true);
  const liveScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isLiveWrite = mode === "live-write";

  const isHtml = language === "html";

  // HTML preview pane: visible by default when editing HTML; updates with a 400ms debounce.
  const [previewVisible, setPreviewVisible] = useState(isHtml);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const [debouncedValue, setDebouncedValue] = useState(content);
  const previewPaneRef = useRef<HTMLDivElement | null>(null);

  // Output side-pane: closed by default; auto-opens when a run produces output.
  const [outputVisible, setOutputVisible] = useState(false);
  const [outputWidth, setOutputWidth] = useState<number | null>(null);
  const outputPaneRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const resizeRef = useRef<{
    startX: number;
    origWidth: number;
    bodyWidth: number;
    target: "output" | "preview";
  } | null>(null);

  // Debounce the iframe srcDoc so typing doesn't remount the iframe per keystroke.
  useEffect(() => {
    if (!isHtml || !previewVisible) return;
    const t = setTimeout(() => setDebouncedValue(value), 400);
    return () => clearTimeout(t);
  }, [value, isHtml, previewVisible]);

  // Auto-reveal the pane when a fresh run produces output.
  useEffect(() => {
    if (output) setOutputVisible(true);
  }, [output]);

  const showOutput = outputVisible && !!onRun;
  const showPreview = isHtml && previewVisible;

  const onDividerDown = useCallback(
    (target: "output" | "preview") => (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      const paneRect =
        target === "output"
          ? outputPaneRef.current?.getBoundingClientRect()
          : previewPaneRef.current?.getBoundingClientRect();
      const bodyRect = bodyRef.current?.getBoundingClientRect();
      if (!paneRect || !bodyRect) return;
      resizeRef.current = {
        startX: e.clientX,
        origWidth: paneRect.width,
        bodyWidth: bodyRect.width,
        target,
      };
    },
    [],
  );

  const onDividerMove = useCallback((e: React.PointerEvent) => {
    if (!resizeRef.current) return;
    const dx = e.clientX - resizeRef.current.startX;
    const maxWidth = Math.max(200, resizeRef.current.bodyWidth - 244);
    const newWidth = Math.max(200, Math.min(maxWidth, resizeRef.current.origWidth - dx));
    if (resizeRef.current.target === "output") setOutputWidth(newWidth);
    else setPreviewWidth(newWidth);
  }, []);

  const onDividerUp = useCallback(() => {
    resizeRef.current = null;
  }, []);

  // Load language extension on change
  useEffect(() => {
    loadLanguageExtension(language).then(setLangExt);
  }, [language]);

  // Reset state when content prop changes (new file opened, or live-write delta)
  useEffect(() => {
    setValue(content);
    if (!isLiveWrite) {
      setDirty(false);
      initialContent.current = content;
    }
  }, [content, isLiveWrite]);

  // Auto-scroll the doc end into view when in live-write mode (debounced).
  useEffect(() => {
    if (!isLiveWrite || !liveWriting) return;
    if (!liveAutoScrollRef.current) return;
    if (liveScrollTimerRef.current !== null) clearTimeout(liveScrollTimerRef.current);
    liveScrollTimerRef.current = setTimeout(() => {
      liveScrollTimerRef.current = null;
      const view = cmRef.current?.view;
      if (!view) return;
      const lastLine = view.state.doc.lines;
      try {
        view.dispatch({
          effects: EditorView.scrollIntoView(view.state.doc.line(lastLine).from, { y: "end" }),
        });
      } catch {
        // Doc shape changed mid-flight; safe to ignore for the next tick.
      }
    }, 120);
    return () => {
      if (liveScrollTimerRef.current !== null) {
        clearTimeout(liveScrollTimerRef.current);
        liveScrollTimerRef.current = null;
      }
    };
  }, [value, isLiveWrite, liveWriting]);

  // When the doc-end auto-scroll should suspend (user scrolled up).
  useEffect(() => {
    if (!isLiveWrite) return;
    const scroller = cmRef.current?.view?.scrollDOM;
    if (!scroller) return;
    const onScroll = () => {
      const atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 16;
      liveAutoScrollRef.current = atBottom;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [isLiveWrite, langExt]);

  // Mirror dirty state into uiStore so the live-write trigger can prompt
  // before discarding unsaved work. Cleared on unmount and on mode change.
  useEffect(() => {
    if (isLiveWrite) return;
    if (dirty) {
      // We only know our own scriptId via the title (sufficient — the trigger
      // matches on scriptId, which is what the parent passes us as `key`).
      // The id is propagated via uiStore.projectEditorTarget; the modal reads
      // it directly. Here we just push the dirty flag.
      const target = useUIStore.getState().projectEditorTarget;
      if (target) useUIStore.getState().setEditorDirty({ scriptId: target.scriptId });
    } else {
      useUIStore.getState().setEditorDirty(null);
    }
    return () => useUIStore.getState().setEditorDirty(null);
  }, [dirty, isLiveWrite]);

  const handleChange = useCallback((val: string) => {
    if (isLiveWrite) return; // read-only
    setValue(val);
    setDirty(val !== initialContent.current);
  }, [isLiveWrite]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      await onSave(value);
      initialContent.current = value;
      setDirty(false);
      notify({ title: "Saved", message: title, color: "teal", autoClose: 2000 });
    } catch {
      notify({ title: "Save failed", message: "Could not save file", color: "red" });
    } finally {
      setSaving(false);
    }
  }, [value, onSave, title]);

  const handleRevert = useCallback(() => {
    setValue(initialContent.current);
    setDirty(false);
  }, []);

  const handleClose = useCallback(() => {
    if (!isLiveWrite && dirty && !confirm("Discard unsaved changes?")) return;
    onClose();
  }, [dirty, isLiveWrite, onClose]);

  const handleDelete = useCallback(async () => {
    if (!onDelete) return;
    if (!confirm(`Delete "${title}"? This cannot be undone.`)) return;
    try {
      await onDelete();
      onClose();
    } catch {
      notify({ title: "Delete failed", message: "Could not delete", color: "red" });
    }
  }, [onDelete, title, onClose]);

  // Ctrl+S / Cmd+S handler
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") {
        e.preventDefault();
        if (dirty && !saving) handleSave();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [dirty, saving, handleSave]);

  const extensions: Extension[] = [themeOverrides];
  if (langExt) extensions.push(langExt);

  const FileIcon = getFileIcon(title, false);
  const color = getFileTypeColor(getFileExtension(title));

  return (
    <FloatingWindow
      className="bonoboFloating"
      title={title}
      titleIcon={<FileIcon size={13} stroke={1.5} color={`var(--bonobo-color-${color}-5)`} />}
      initialPos={{ left: 200, top: 100 }}
      defaultWidth="min(640px, calc(100vw - 40px))"
      defaultHeight="min(480px, calc(100vh - 120px))"
      onClose={handleClose}
      headerExtras={
        <>
          {isLiveWrite && liveWriting && (
            <span className={classes.liveWritePill} title="Model is writing to this file">
              <span className={classes.liveWriteDot} aria-hidden="true" />
              Writing… ({formatBytes(liveByteCount)})
            </span>
          )}
          {!isLiveWrite && dirty && <span className={classes.dirtyDot} title="Unsaved changes" />}
          {!isLiveWrite && dirty && (
            <>
              <Tooltip label="Revert changes">
                <ActionIcon variant="subtle" size="xs" onClick={handleRevert} className={utilClasses.fwBtn}>
                  <IconArrowBack size={12} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Save (Ctrl+S)">
                <ActionIcon
                  variant="subtle"
                  size="xs"
                  color="teal"
                  loading={saving}
                  onClick={handleSave}
                  className={utilClasses.fwBtn}
                >
                  <IconDeviceFloppy size={12} />
                </ActionIcon>
              </Tooltip>
            </>
          )}
          <div className={classes.headerActions}>
            {onRun && (
              <Tooltip label="Run">
                <ActionIcon
                  variant="subtle"
                  size="xs"
                  color="green"
                  loading={running}
                  onClick={() => onRun()}
                  className={utilClasses.fwBtn}
                >
                  <IconPlayerPlay size={12} />
                </ActionIcon>
              </Tooltip>
            )}
            {onRun && (
              <Tooltip label={outputVisible ? "Hide output" : "Show output"}>
                <ActionIcon
                  variant="subtle"
                  size="xs"
                  color={outputVisible ? "teal" : "gray"}
                  onClick={() => setOutputVisible((v) => !v)}
                  className={utilClasses.fwBtn}
                >
                  <IconTerminal2 size={12} />
                </ActionIcon>
              </Tooltip>
            )}
            {isHtml && (
              <Tooltip label={previewVisible ? "Hide preview" : "Show preview"}>
                <ActionIcon
                  variant="subtle"
                  size="xs"
                  color={previewVisible ? "teal" : "gray"}
                  onClick={() => setPreviewVisible((v) => !v)}
                  className={utilClasses.fwBtn}
                >
                  <IconEye size={12} />
                </ActionIcon>
              </Tooltip>
            )}
            {onDelete && (
              <Tooltip label="Delete">
                <ActionIcon variant="subtle" size="xs" color="red" onClick={handleDelete} className={utilClasses.fwBtn}>
                  <IconTrash size={12} />
                </ActionIcon>
              </Tooltip>
            )}
          </div>
        </>
      }
    >
      <div ref={bodyRef} className={classes.body}>
        <div className={classes.editorWrap}>
          <CodeMirror
            ref={cmRef}
            value={value}
            onChange={handleChange}
            theme={oneDark}
            extensions={extensions}
            height="100%"
            editable={!(isLiveWrite && liveWriting)}
            basicSetup={{
              lineNumbers: true,
              foldGutter: true,
              bracketMatching: true,
              autocompletion: false,
              highlightActiveLine: true,
              indentOnInput: true,
            }}
          />
        </div>
        {showPreview && (
          <>
            <div
              className={classes.outputDivider}
              onPointerDown={onDividerDown("preview")}
              onPointerMove={onDividerMove}
              onPointerUp={onDividerUp}
              onPointerCancel={onDividerUp}
              title="Drag to resize"
            />
            <div
              ref={previewPaneRef}
              className={classes.previewPane}
              style={previewWidth != null ? { flex: `0 0 ${previewWidth}px`, maxWidth: "none" } : undefined}
            >
              <iframe
                key={debouncedValue}
                className={classes.previewFrame}
                srcDoc={debouncedValue}
                sandbox="allow-scripts"
                title="HTML preview"
              />
            </div>
          </>
        )}
        {showOutput && (
          <>
            <div
              className={classes.outputDivider}
              onPointerDown={onDividerDown("output")}
              onPointerMove={onDividerMove}
              onPointerUp={onDividerUp}
              onPointerCancel={onDividerUp}
              title="Drag to resize"
            />
            <div
              ref={outputPaneRef}
              className={classes.outputPane}
              style={outputWidth != null ? { flex: `0 0 ${outputWidth}px`, maxWidth: "none" } : undefined}
            >
              {output && (
                <pre className={`${classes.outputBody} bonobo-scrollbar-thin`}>
                  {output.output || "(no output)"}
                </pre>
              )}
              <div className={classes.outputFooter}>
                {output && onClearOutput && (
                  <button
                    type="button"
                    className={classes.outputClose}
                    onClick={onClearOutput}
                    title="Clear output"
                    aria-label="Clear output"
                  >
                    <IconX size={11} stroke={2.5} />
                  </button>
                )}
                <IconTerminal2 size={11} stroke={1.5} />
                <span className={classes.outputTitle}>Output</span>
                {output && (
                  <span
                    className={classes.outputExit}
                    data-nonzero={output.exitCode !== 0 || undefined}
                    title={output.exitCode === 0 ? "exit 0" : `exit ${output.exitCode}`}
                  >
                    exit {output.exitCode}
                  </span>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </FloatingWindow>
  );
}
