import { useEffect } from "react";
import type { RefObject } from "react";
import classes from "./StreamingMarkdown.module.css";

export interface UseCodeBlockEnhancementsOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  processedContent: string;
  /** Current word-wrap state. Toggle via the toolbar button. */
  codeWordWrap?: boolean;
  /** Callback to send code to a terminal. If omitted, "Run in terminal" button is hidden. */
  sendToTerminal?: ((data: string) => void) | null;
  /** Callback for toast/notification messages (e.g., "Copied to clipboard"). */
  onToast?: (msg: string) => void;
}

/**
 * Enhances code blocks rendered by Streamdown with:
 * - Word wrap toggle
 * - Collapse/expand for long blocks
 * - Run-in-terminal button for shell blocks
 * - Copy and download buttons
 * - Diff line highlighting
 * - Horizontal scroll overflow indicator
 */
export function useCodeBlockEnhancements({
  containerRef,
  processedContent,
  codeWordWrap = false,
  sendToTerminal,
  onToast,
}: UseCodeBlockEnhancementsOptions): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    for (const body of container.querySelectorAll<HTMLElement>('[data-streamdown="code-block-body"]')) {
      body.setAttribute("data-word-wrap", String(codeWordWrap));
      const wrapBtn = body.closest('[data-streamdown="code-block"]')
        ?.querySelector<HTMLElement>(`.${classes.codeToolbar} button[title="Toggle word wrap"]`);
      if (wrapBtn) wrapBtn.setAttribute("data-active", String(codeWordWrap));
    }
  }, [codeWordWrap]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const COLLAPSE_LINE_THRESHOLD = 15;
    const SHELL_LANGS = new Set(["bash", "sh", "shell", "zsh"]);
    const LANG_EXT: Record<string, string> = {
      python: "py", javascript: "js", typescript: "ts", ruby: "rb", rust: "rs",
      bash: "sh", shell: "sh", zsh: "sh", markdown: "md", yaml: "yml", plaintext: "txt",
    };
    const scrollCleanups: Array<() => void> = [];

    const makeStrokeIcon = (pathDs: string | string[], size = 14): SVGSVGElement => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("width", String(size));
      svg.setAttribute("height", String(size));
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      for (const d of Array.isArray(pathDs) ? pathDs : [pathDs]) {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", d);
        svg.appendChild(path);
      }
      return svg;
    };

    const ICON_WRAP = "M4 6h16M4 12h11a3 3 0 0 1 0 6h-4l2-2m-2 2 2 2M4 18h4";
    const ICON_CHEVRON_DOWN = "M6 9l6 6 6-6";
    const ICON_CHEVRON_RIGHT = "M9 6l6 6-6 6";
    const ICON_TERMINAL = "M4 17l6-6-6-6M12 19h8";
    const ICON_COPY = [
      "M7 7m0 2.667a2.667 2.667 0 0 1 2.667-2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1-2.667 2.667h-8.666a2.667 2.667 0 0 1-2.667-2.667z",
      "M4.012 16.737a2.005 2.005 0 0 1-1.012-1.737v-10c0-1.1 .9-2 2-2h10c.75 0 1.158.385 1.5 1",
    ];
    const ICON_DOWNLOAD = [
      "M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
      "M7 11l5 5 5-5",
      "M12 4v12",
    ];

    const enhanceCodeBlocks = () => {
      const codeBlocks = container.querySelectorAll<HTMLElement>('[data-streamdown="code-block"]');

      for (const block of codeBlocks) {
        if (block.querySelector(`.${classes.codeToolbar}`)) continue;

        const header = block.querySelector<HTMLElement>('[data-streamdown="code-block-header"]');
        const body = block.querySelector<HTMLElement>('[data-streamdown="code-block-body"]');
        if (!header || !body) continue;

        const lang = block.getAttribute("data-language") ?? "";
        const codeEl = body.querySelector("pre code");
        const lineCount = codeEl ? codeEl.children.length : 0;

        body.setAttribute("data-word-wrap", String(codeWordWrap));

        const toolbar = document.createElement("div");
        toolbar.className = classes.codeToolbar;

        // Word wrap toggle
        const wrapBtn = document.createElement("button");
        wrapBtn.title = "Toggle word wrap";
        wrapBtn.appendChild(makeStrokeIcon(ICON_WRAP));
        wrapBtn.setAttribute("data-active", String(codeWordWrap));
        wrapBtn.addEventListener("click", () => {
          const current = body.getAttribute("data-word-wrap") === "true";
          body.setAttribute("data-word-wrap", String(!current));
          wrapBtn.setAttribute("data-active", String(!current));
        });
        toolbar.appendChild(wrapBtn);

        // Collapse toggle
        if (lineCount > COLLAPSE_LINE_THRESHOLD) {
          const collapseBtn = document.createElement("button");
          collapseBtn.title = "Collapse/expand";
          collapseBtn.appendChild(makeStrokeIcon(ICON_CHEVRON_DOWN));
          block.setAttribute("data-collapsed", "false");
          collapseBtn.addEventListener("click", () => {
            const collapsed = block.getAttribute("data-collapsed") === "true";
            block.setAttribute("data-collapsed", String(!collapsed));
            while (collapseBtn.firstChild) collapseBtn.removeChild(collapseBtn.firstChild);
            collapseBtn.appendChild(makeStrokeIcon(collapsed ? ICON_CHEVRON_DOWN : ICON_CHEVRON_RIGHT));
            collapseBtn.title = collapsed ? "Collapse" : "Expand";
          });
          toolbar.appendChild(collapseBtn);
        }

        // Run in terminal
        if (SHELL_LANGS.has(lang) && sendToTerminal) {
          const runBtn = document.createElement("button");
          runBtn.title = "Run in terminal";
          runBtn.appendChild(makeStrokeIcon(ICON_TERMINAL));
          runBtn.addEventListener("click", () => {
            const code = codeEl?.textContent ?? "";
            if (!code.trim()) return;
            sendToTerminal(code.trim() + "\n");
            const feedback = document.createElement("span");
            feedback.className = classes.runFeedback;
            feedback.textContent = "sent";
            toolbar.appendChild(feedback);
            setTimeout(() => feedback.remove(), 1500);
          });
          toolbar.appendChild(runBtn);
        }

        // Copy button
        const copyBtn = document.createElement("button");
        copyBtn.title = "Copy code";
        copyBtn.appendChild(makeStrokeIcon(ICON_COPY));
        copyBtn.addEventListener("click", () => {
          const code = codeEl?.textContent ?? "";
          navigator.clipboard.writeText(code).catch(() => {});
          onToast?.("Copied to clipboard");
        });
        toolbar.appendChild(copyBtn);

        // Download button
        const dlBtn = document.createElement("button");
        dlBtn.title = "Download code";
        dlBtn.appendChild(makeStrokeIcon(ICON_DOWNLOAD));
        dlBtn.addEventListener("click", () => {
          const code = codeEl?.textContent ?? "";
          const ext = LANG_EXT[lang] ?? (lang || "txt");
          const blob = new Blob([code], { type: "text/plain" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `snippet.${ext}`;
          a.click();
          URL.revokeObjectURL(url);
        });
        toolbar.appendChild(dlBtn);

        header.appendChild(toolbar);

        // Diff line highlighting
        if (lang === "diff" && codeEl) {
          for (const lineSpan of codeEl.children) {
            const text = lineSpan.textContent ?? "";
            if (text.startsWith("+") && !text.startsWith("+++")) lineSpan.classList.add("diff-add");
            else if (text.startsWith("-") && !text.startsWith("---")) lineSpan.classList.add("diff-remove");
          }
        }

        // Scroll overflow indicator
        const scrollFade = document.createElement("div");
        scrollFade.className = classes.scrollFade;
        scrollFade.style.display = "none";
        block.style.position = "relative";
        block.appendChild(scrollFade);

        const checkOverflow = () => {
          const hasOverflow = body.scrollWidth > body.clientWidth + 1;
          const atRight = body.scrollLeft >= body.scrollWidth - body.clientWidth - 1;
          scrollFade.style.display = hasOverflow && !atRight ? "" : "none";
        };
        checkOverflow();
        body.addEventListener("scroll", checkOverflow, { passive: true });
        scrollCleanups.push(() => body.removeEventListener("scroll", checkOverflow));
      }
    };

    enhanceCodeBlocks();
    const observer = new MutationObserver(enhanceCodeBlocks);
    observer.observe(container, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      for (const cleanup of scrollCleanups) cleanup();
    };
  }, [processedContent]);
}
