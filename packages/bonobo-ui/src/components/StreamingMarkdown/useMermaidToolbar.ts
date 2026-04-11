import { useEffect } from "react";
import type { RefObject } from "react";
import classes from "./StreamingMarkdown.module.css";

export interface UseMermaidToolbarOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  processedContent: string;
  /** Callback when "Open in panel" is clicked. Receives the SVG HTML string. */
  onOpenDiagram?: (svgHtml: string) => void;
}

/**
 * Injects custom mermaid diagram toolbars (copy source, download SVG, open in panel)
 * via MutationObserver.
 */
export function useMermaidToolbar({
  containerRef,
  processedContent,
  onOpenDiagram,
}: UseMermaidToolbarOptions): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const makeIcon = (pathD: string): SVGSVGElement => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("width", "14");
      svg.setAttribute("height", "14");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("fill", "currentColor");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("fill-rule", "evenodd");
      path.setAttribute("d", pathD);
      svg.appendChild(path);
      return svg;
    };

    const ICON_COPY = "M2.75.5A1.75 1.75 0 001 2.25v7.5c0 .966.784 1.75 1.75 1.75h1V10h-1a.25.25 0 01-.25-.25v-7.5A.25.25 0 012.75 2h5.5a.25.25 0 01.25.25V3h1.5v-.75A1.75 1.75 0 008.25.5h-5.5zM7.75 4.5A1.75 1.75 0 006 6.25v7.5c0 .966.784 1.75 1.75 1.75h5.5A1.75 1.75 0 0015 13.75v-7.5A1.75 1.75 0 0013.25 4.5h-5.5zM7.5 6.25a.25.25 0 01.25-.25h5.5a.25.25 0 01.25.25v7.5a.25.25 0 01-.25.25h-5.5a.25.25 0 01-.25-.25v-7.5z";
    const ICON_DOWNLOAD = "M8.75 1v7.689l1.97-1.97.53-.53L12.31 7.25l-.53.53-3.177 3.177a.75.75 0 01-1.06 0L4.366 7.78l-.53-.53L4.896 6.19l.53.53 1.97 1.97V1h1.354zM13.5 9.25v4.25h-11V9.25H1v5a.75.75 0 00.75.75h12.5a.75.75 0 00.75-.75v-5h-1.5z";
    const ICON_PANEL = "M1.5 2A1.5 1.5 0 000 3.5v9A1.5 1.5 0 001.5 14h13a1.5 1.5 0 001.5-1.5v-9A1.5 1.5 0 0014.5 2h-13zm0 1h13a.5.5 0 01.5.5v9a.5.5 0 01-.5.5h-5V3h-8a.5.5 0 01.5-.5z";

    const addToolbars = () => {
      const mermaidEls = container.querySelectorAll<HTMLElement>('[data-streamdown="mermaid"]');
      for (const el of mermaidEls) {
        if (el.querySelector(`.${classes.mermaidToolbar}`)) continue;
        const svg = el.querySelector("svg");
        if (!svg) continue;

        const builtinActions = el.querySelector('[data-streamdown="mermaid-block-actions"]');
        if (builtinActions) builtinActions.remove();

        const toolbar = document.createElement("div");
        toolbar.className = classes.mermaidToolbar;

        // Copy source
        const copyBtn = document.createElement("button");
        copyBtn.title = "Copy diagram source";
        copyBtn.appendChild(makeIcon(ICON_COPY));
        copyBtn.addEventListener("click", () => {
          const mermaidBlocks = processedContent.match(/```mermaid\n([\s\S]*?)```/g);
          if (mermaidBlocks) {
            const allEls = container.querySelectorAll('[data-streamdown="mermaid"]');
            let idx = 0;
            for (let i = 0; i < allEls.length; i++) {
              if (allEls[i] === el) { idx = i; break; }
            }
            const block = mermaidBlocks[idx];
            if (block) navigator.clipboard.writeText(block.replace(/^```mermaid\n/, "").replace(/```$/, "")).catch(() => {});
          }
        });
        toolbar.appendChild(copyBtn);

        // Download SVG
        const dlBtn = document.createElement("button");
        dlBtn.title = "Download as SVG";
        dlBtn.appendChild(makeIcon(ICON_DOWNLOAD));
        dlBtn.addEventListener("click", () => {
          const blob = new Blob([svg.outerHTML], { type: "image/svg+xml" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "diagram.svg";
          a.click();
          URL.revokeObjectURL(url);
        });
        toolbar.appendChild(dlBtn);

        // Open in panel
        if (onOpenDiagram) {
          const panelBtn = document.createElement("button");
          panelBtn.title = "Open in side panel";
          panelBtn.appendChild(makeIcon(ICON_PANEL));
          panelBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            onOpenDiagram(svg.outerHTML);
          });
          toolbar.appendChild(panelBtn);
        }

        const label = document.createElement("span");
        label.className = classes.mermaidLabel;
        label.textContent = "mermaid";
        toolbar.appendChild(label);

        const header = el.querySelector("span, [class*='language']");
        if (header && header.textContent?.trim() === "mermaid" && header !== label) {
          (header as HTMLElement).style.display = "none";
        }

        el.appendChild(toolbar);
      }
    };

    addToolbars();
    const observer = new MutationObserver(addToolbars);
    observer.observe(container, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [processedContent, onOpenDiagram]);
}
