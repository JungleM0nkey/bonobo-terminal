import { StreamingMarkdown as BaseStreamingMarkdown } from "@bonobo/ui";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import "./codeBlockOverrides.css";

const showToast = (msg: string) => useUIStore.getState().showToast(msg);

const HTML_LANGS = new Set(["html", "xml", "svg", "xhtml"]);

const EYE_PATHS = [
  "M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12z",
  "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
];

function makeIconButton(): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.title = "Open in viewer";
  btn.setAttribute("data-html-preview-btn", "");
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
  for (const d of EYE_PATHS) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  btn.appendChild(svg);
  return btn;
}

// Inject an "Open in viewer" button into the toolbar of every HTML/XML/SVG
// code block in the document. Scoped-per-component MutationObservers proved
// unreliable because:
//   - @bonobo/ui's own observer adds the toolbar asynchronously relative to
//     React's effect cycle, so a scoped observer may miss late mutations.
//   - Hot-Module-Reload swaps the component code but keeps existing instances
//     mounted, so new effects never re-run on the already-rendered DOM.
// A single document-level observer sidesteps both problems: it scans the
// entire DOM on install, and picks up every subsequent mutation regardless
// of which component produced it. Idempotent via `data-html-preview-btn`.
function enhanceAll(root: ParentNode) {
  const blocks = root.querySelectorAll('[data-streamdown="code-block"]');
  for (const block of blocks) {
    const lang = block.getAttribute("data-language") ?? "";
    if (!HTML_LANGS.has(lang)) continue;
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

    // 1. Ensure eye button is present (first child). Idempotent.
    if (!block.querySelector("[data-html-preview-btn]")) {
      const btn = makeIconButton();
      btn.addEventListener("click", () => {
        const code = block.querySelector('[data-streamdown="code-block-body"] pre code');
        const text = code?.textContent ?? "";
        if (text.trim()) useUIStore.getState().openHtmlPreview(text);
      });
      toolbar.insertBefore(btn, toolbar.firstChild);
    }

    // 2. Move the bonobo-ui Copy button to slot 2 (immediately after the eye).
    //    bonobo-ui may add the copy button after this pass; re-runs on every
    //    mutation, so we always re-check position.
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

  return (
    <BaseStreamingMarkdown
      content={content}
      isStreaming={isStreaming}
      onOpenDiagram={openDiagramPanel}
      codeWordWrap={codeWordWrap}
      sendToTerminal={sendToTerminal}
      onToast={showToast}
    />
  );
}
