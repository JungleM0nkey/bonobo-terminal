import { StreamingMarkdown as BaseStreamingMarkdown } from "@bonobo/ui";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { resolveScriptByPath } from "../../services/projectApi";
import "./codeBlockOverrides.css";

const showToast = (msg: string) => useUIStore.getState().showToast(msg);

const HTML_LANGS = new Set(["html", "xml", "svg", "xhtml"]);

// Tabler "edit-2" pencil outline.
const PENCIL_PATHS = [
  "M4 20h4L18.5 9.5a1.5 1.5 0 0 0 0-2.121l-1.879-1.879a1.5 1.5 0 0 0-2.121 0L4 16v4z",
  "M13.5 6.5l4 4",
];

function makeIconButton(): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.title = "Open in editor";
  btn.setAttribute("data-html-editor-btn", "");
  btn.setAttribute("type", "button");
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of PENCIL_PATHS) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  btn.appendChild(svg);
  return btn;
}

/** Walk up from the code block looking for a ToolCallInline wrapper that
 *  stamped the originating file path on itself (see ToolCallInline.tsx). */
function findToolPath(el: Element): string | null {
  let cur: Element | null = el.parentElement;
  while (cur) {
    const p = cur.getAttribute("data-tool-path");
    if (p) return p;
    cur = cur.parentElement;
  }
  return null;
}

async function openEditorForPath(path: string) {
  try {
    const match = await resolveScriptByPath(path);
    if (match) {
      useUIStore.getState().openProjectEditor(match.projectId, match.scriptId);
    } else {
      showToast("File is not tracked in any project");
    }
  } catch {
    showToast("Failed to open editor");
  }
}

// Inject an "Open in editor" button into the toolbar of every HTML/XML/SVG
// code block rendered inside a tool-call wrapper that carries a path. Uses a
// single document-level observer (see history note below for rationale).
// Idempotent via `data-html-editor-btn`.
function enhanceAll(root: ParentNode) {
  const blocks = root.querySelectorAll('[data-streamdown="code-block"]');
  for (const block of blocks) {
    const lang = block.getAttribute("data-language") ?? "";
    if (!HTML_LANGS.has(lang)) continue;

    const path = findToolPath(block);
    if (!path) continue; // raw chat code blocks have no file — skip

    const header = block.querySelector('[data-streamdown="code-block-header"]');
    if (!header) continue;
    // Locate the bonobo-ui toolbar — last header child that contains a button.
    let toolbar: HTMLElement | null = null;
    for (const child of Array.from(header.children).reverse()) {
      if (child instanceof HTMLElement && child.querySelector("button")) {
        toolbar = child;
        break;
      }
    }
    if (!toolbar) continue;

    // 1. Ensure the edit button exists (first child). Always refresh its path
    //    attribute — the code block may be re-bound to a different tool call
    //    across React renders.
    let btn = block.querySelector<HTMLButtonElement>("[data-html-editor-btn]");
    if (!btn) {
      btn = makeIconButton();
      btn.addEventListener("click", () => {
        const p = btn!.getAttribute("data-path");
        if (p) openEditorForPath(p);
      });
      toolbar.insertBefore(btn, toolbar.firstChild);
    }
    btn.setAttribute("data-path", path);

    // 2. Move the bonobo-ui Copy button to slot 2 (immediately after the edit).
    const copy = toolbar.querySelector<HTMLElement>('button[title="Copy code"]');
    if (copy && copy !== toolbar.children[1]) {
      toolbar.insertBefore(copy, toolbar.children[1] ?? null);
    }
  }
}

declare global {
  interface Window { __bonoboHtmlPreviewObserver?: MutationObserver }
}

function installHtmlPreviewObserver() {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__bonoboHtmlPreviewObserver) return;
  const start = () => {
    enhanceAll(document.body);
    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.addedNodes.length > 0) {
          enhanceAll(document.body);
          return;
        }
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    window.__bonoboHtmlPreviewObserver = obs;
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
}

installHtmlPreviewObserver();

interface StreamingMarkdownProps {
  content: string;
  isStreaming?: boolean;
}

export function StreamingMarkdown({ content, isStreaming = false }: StreamingMarkdownProps) {
  const openDiagramPanel = useUIStore((s) => s.openDiagramPanel);
  const codeWordWrap = useSettingsStore((s) => s.codeWordWrap);
  const sendToTerminal = useUIStore((s) => s.sendToTerminal);
  const runInTerminal = useUIStore((s) => s.runInTerminal);
  // Prefer the typed `run:block` event so the chat-launched command shows up
  // as a tracked OSC 633 tool block; fall back to keystroke streaming if the
  // production renderer hasn't registered runInTerminal yet.
  const runner = runInTerminal
    ? (text: string) => runInTerminal(text.replace(/[\r\n]+$/, ""))
    : sendToTerminal;

  return (
    <BaseStreamingMarkdown
      content={content}
      isStreaming={isStreaming}
      onOpenDiagram={openDiagramPanel}
      codeWordWrap={codeWordWrap}
      sendToTerminal={runner}
      onToast={showToast}
    />
  );
}
