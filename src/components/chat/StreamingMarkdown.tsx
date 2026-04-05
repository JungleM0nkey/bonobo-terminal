import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconExternalLink, IconCopy, IconX } from "@tabler/icons-react";
import { Streamdown } from "streamdown";
import type { DiagramPlugin } from "streamdown";
import type { MermaidConfig } from "mermaid";

type MermaidAPI = typeof import("mermaid").default;
let mermaidInstance: MermaidAPI | null = null;
let mermaidLoading: Promise<MermaidAPI> | null = null;

function getMermaid(): Promise<MermaidAPI> {
  if (mermaidInstance) return Promise.resolve(mermaidInstance);
  if (!mermaidLoading) {
    mermaidLoading = import("mermaid").then((m) => {
      mermaidInstance = m.default;
      return mermaidInstance;
    });
  }
  return mermaidLoading;
}
import "streamdown/styles.css";
import { ModalPortal } from "../shared/ModalPortal.js";
import classes from "./StreamingMarkdown.module.css";
import { preprocessMermaid } from "./mermaidSanitizer";
import { normalizeMarkdown, autolinkUrls } from "./markdownNormalizer";
import { shikiPlugin } from "./shikiHighlighter";
import { useUIStore } from "../../stores/uiStore.js";

const showToast = (msg: string) => useUIStore.getState().showToast(msg);

const MERMAID_CONFIG: MermaidConfig = {
  theme: "dark",
  suppressErrorRendering: true,
  flowchart: { htmlLabels: true },
  themeVariables: {
    darkMode: true,
    background: "#0B0D17",
    primaryColor: "#3b82f6",
    primaryTextColor: "#e2e8f0",
    primaryBorderColor: "rgba(59,130,246,0.5)",
    secondaryColor: "#10b981",
    secondaryTextColor: "#e2e8f0",
    secondaryBorderColor: "rgba(16,185,129,0.4)",
    tertiaryColor: "#a855f7",
    lineColor: "rgba(148,163,184,0.5)",
    textColor: "#e2e8f0",
    mainBkg: "rgba(30,30,46,0.92)",
    nodeBorder: "rgba(59,130,246,0.5)",
    clusterBkg: "rgba(30,30,46,0.6)",
    clusterBorder: "rgba(100,116,139,0.3)",
    titleColor: "#e2e8f0",
    edgeLabelBackground: "rgba(30,30,46,0.9)",
    nodeTextColor: "#e2e8f0",
  },
};

interface LinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  url: string;
}

function LinkConfirmModal({ isOpen, onClose, onConfirm, url }: LinkModalProps) {
  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(url).catch(() => {});
    showToast(`Copied: ${url}`);
    onClose();
  }, [url, onClose]);

  return (
    <ModalPortal open={isOpen} onClose={onClose}>
      <div className={classes.linkModal}>
        <div className={classes.linkModalHeader}>
          <span className={classes.linkModalTitle}>Open link</span>
          <button
            type="button"
            className={classes.linkModalClose}
            onClick={onClose}
          >
            <IconX size={12} />
          </button>
        </div>
        <div className={classes.linkModalBody}>
          <div className={classes.linkUrl}>{url}</div>
        </div>
        <div className={classes.linkModalActions}>
          <button type="button" className={classes.linkModalBtn} onClick={handleCopy}>
            Copy URL
          </button>
          <button type="button" className={classes.linkModalBtn} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={classes.linkModalBtnPrimary} onClick={onConfirm}>
            Open
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}

interface MermaidErrorProps {
  chart: string;
  error: string;
  retry: () => void;
}

function MermaidErrorFallback({ chart, error, retry }: MermaidErrorProps) {
  const [showSource, setShowSource] = useState(false);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(chart).catch(() => {});
  }, [chart]);

  return (
    <div className={classes.mermaidError}>
      <div className={classes.mermaidErrorHeader}>
        <span>Diagram failed to render</span>
        <div className={classes.mermaidErrorActions}>
          <button className={classes.linkBtn} onClick={retry}>
            retry
          </button>
          <button className={classes.linkBtn} onClick={() => setShowSource((s) => !s)}>
            {showSource ? "hide source" : "show source"}
          </button>
          <button className={classes.linkBtn} onClick={handleCopy}>
            copy source
          </button>
        </div>
      </div>
      <div className={classes.mermaidErrorMsg}>{error}</div>
      {showSource && (
        <pre className={classes.mermaidErrorSource}>
          <code>{chart}</code>
        </pre>
      )}
    </div>
  );
}

interface StreamingMarkdownProps {
  content: string;
  isStreaming?: boolean;
}

export function StreamingMarkdown({
  content,
  isStreaming = false,
}: StreamingMarkdownProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const openDiagramPanel = useUIStore((s) => s.openDiagramPanel);
  const [mermaidReady, setMermaidReady] = useState(() => mermaidInstance !== null);

  // Trigger lazy-load of mermaid on first mount
  useEffect(() => {
    if (!mermaidInstance) {
      getMermaid().then(() => setMermaidReady(true));
    }
  }, []);
  // normalizeMarkdown fixes broken formatting (missing blank lines before headers,
  // headers without spaces after #, fences glued to text). Runs during streaming too
  // (lightweight — ~6 regex passes on a string, <0.1ms even at 10KB).
  // preprocessMermaid is heavier (7+ scans + splits) and only needed post-stream.
  const processedContent = useMemo(
    () => {
      const normalized = autolinkUrls(normalizeMarkdown(content));
      return isStreaming ? normalized : preprocessMermaid(normalized);
    },
    [content, isStreaming],
  );

  // Inject our own toolbar on rendered mermaid diagrams (replaces Streamdown's built-in controls)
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

        // Remove Streamdown's built-in actions bar if present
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
        const panelBtn = document.createElement("button");
        panelBtn.title = "Open in side panel";
        panelBtn.appendChild(makeIcon(ICON_PANEL));
        panelBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          openDiagramPanel(svg.outerHTML);
        });
        toolbar.appendChild(panelBtn);

        // "mermaid" label — pushed to the right
        const label = document.createElement("span");
        label.className = classes.mermaidLabel;
        label.textContent = "mermaid";
        toolbar.appendChild(label);

        // Hide Streamdown's built-in language header if present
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
  }, [processedContent, openDiagramPanel]);
  // ── Code block enhancements (word wrap, collapse, run, diff, scroll) ──
  const codeWordWrap = useUIStore((s) => s.codeWordWrap);

  // Sync global word wrap to all existing code blocks when the setting changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    for (const body of container.querySelectorAll<HTMLElement>('[data-streamdown="code-block-body"]')) {
      body.setAttribute("data-word-wrap", String(codeWordWrap));
      // Also update the wrap button active state
      const wrapBtn = body.closest('[data-streamdown="code-block"]')
        ?.querySelector<HTMLElement>(`.${classes.codeToolbar} button[title="Toggle word wrap"]`);
      if (wrapBtn) wrapBtn.setAttribute("data-active", String(codeWordWrap));
    }
  }, [codeWordWrap]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const COLLAPSE_LINE_THRESHOLD = 15;
    const SHELL_LANGS = new Set(["bash", "sh", "shell", "zsh", ""]);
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

    // Tabler-style icon paths (stroke-based, 24x24 viewBox)
    const ICON_WRAP = "M4 6h16M4 12h11a3 3 0 0 1 0 6h-4l2-2m-2 2 2 2M4 18h4";
    const ICON_CHEVRON_DOWN = "M6 9l6 6 6-6";
    const ICON_CHEVRON_RIGHT = "M9 6l6 6-6 6";
    const ICON_TERMINAL = "M4 17l6-6-6-6M12 19h8";
    // Multi-path Tabler icons for copy/download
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
      const globalWrap = useUIStore.getState().codeWordWrap;

      for (const block of codeBlocks) {
        if (block.querySelector(`.${classes.codeToolbar}`)) continue;

        const header = block.querySelector<HTMLElement>('[data-streamdown="code-block-header"]');
        const body = block.querySelector<HTMLElement>('[data-streamdown="code-block-body"]');
        if (!header || !body) continue;

        const lang = block.getAttribute("data-language") ?? "";
        const codeEl = body.querySelector("pre code");
        const lineCount = codeEl ? codeEl.children.length : 0;

        // Apply global word wrap default
        body.setAttribute("data-word-wrap", String(globalWrap));

        // Toolbar container
        const toolbar = document.createElement("div");
        toolbar.className = classes.codeToolbar;

        // Word wrap toggle
        const wrapBtn = document.createElement("button");
        wrapBtn.title = "Toggle word wrap";
        wrapBtn.appendChild(makeStrokeIcon(ICON_WRAP));
        wrapBtn.setAttribute("data-active", String(globalWrap));
        wrapBtn.addEventListener("click", () => {
          const current = body.getAttribute("data-word-wrap") === "true";
          body.setAttribute("data-word-wrap", String(!current));
          wrapBtn.setAttribute("data-active", String(!current));
        });
        toolbar.appendChild(wrapBtn);

        // Collapse toggle (only for blocks > threshold)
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

        // Run in terminal (shell blocks only)
        if (SHELL_LANGS.has(lang)) {
          const runBtn = document.createElement("button");
          runBtn.title = "Run in terminal";
          runBtn.appendChild(makeStrokeIcon(ICON_TERMINAL));
          runBtn.addEventListener("click", () => {
            const sendFn = useUIStore.getState().sendToTerminal;
            if (!sendFn) return;
            const code = codeEl?.textContent ?? "";
            if (!code.trim()) return;
            sendFn(code.trim() + "\n");
            const feedback = document.createElement("span");
            feedback.className = classes.runFeedback;
            feedback.textContent = "sent";
            toolbar.appendChild(feedback);
            setTimeout(() => feedback.remove(), 1500);
          });
          toolbar.appendChild(runBtn);
        }

        // Copy button (replaces Streamdown's built-in, hidden via CSS)
        const copyBtn = document.createElement("button");
        copyBtn.title = "Copy code";
        copyBtn.appendChild(makeStrokeIcon(ICON_COPY));
        copyBtn.addEventListener("click", () => {
          const code = codeEl?.textContent ?? "";
          navigator.clipboard.writeText(code).catch(() => {});
          showToast("Copied to clipboard");
        });
        toolbar.appendChild(copyBtn);

        // Download button
        const dlBtn = document.createElement("button");
        dlBtn.title = "Download code";
        dlBtn.appendChild(makeStrokeIcon(ICON_DOWNLOAD));
        dlBtn.addEventListener("click", () => {
          const code = codeEl?.textContent ?? "";
          const ext = lang || "txt";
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

        // Diff line highlighting for ```diff blocks
        if (lang === "diff" && codeEl) {
          for (const lineSpan of codeEl.children) {
            const text = lineSpan.textContent ?? "";
            if (text.startsWith("+") && !text.startsWith("+++")) {
              lineSpan.classList.add("diff-add");
            } else if (text.startsWith("-") && !text.startsWith("---")) {
              lineSpan.classList.add("diff-remove");
            }
          }
        }

        // Scroll overflow indicator — injected as a sibling div (not ::after, which
        // gets clipped by overflow-x:auto on the body element)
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

  const mermaidOpts = useMemo(
    () => ({
      config: MERMAID_CONFIG,
      errorComponent: MermaidErrorFallback,
    }),
    []
  );
  const mermaidPlugin: DiagramPlugin = useMemo(
    () => ({
      name: "mermaid" as const,
      type: "diagram" as const,
      language: "mermaid",
      getMermaid: (config?: MermaidConfig) => {
        if (!mermaidInstance) throw new Error("Mermaid not loaded");
        mermaidInstance.initialize({ startOnLoad: false, ...MERMAID_CONFIG, ...config });
        return mermaidInstance;
      },
    }),
    [mermaidReady]
  );
  const linkSafety = useMemo(
    () => ({
      enabled: true,
      renderModal: (props: LinkModalProps) => <LinkConfirmModal {...props} />,
    }),
    []
  );

  const controls = useMemo(
    () => ({
      table: { copy: true, download: false, fullscreen: false },
      code: false, // We provide our own copy/download in the code toolbar
      mermaid: false, // We inject our own toolbar via MutationObserver
    }),
    []
  );
  const animated = useMemo(
    () => (isStreaming ? { animation: "fadeIn" as const, duration: 150 } : false),
    [isStreaming]
  );

  // Don't pass the mermaid plugin while streaming — partial code blocks
  // cause constant parse errors that flash red error containers.
  // Mermaid renders once streaming completes and mode switches to "static".
  // Also skip when mermaid hasn't lazy-loaded yet.
  const plugins = useMemo(
    () => ({
      code: shikiPlugin,
      ...(isStreaming || !mermaidReady ? {} : { mermaid: mermaidPlugin }),
    }),
    [isStreaming, mermaidReady, mermaidPlugin]
  );

  // ── URL right-click context menu ──────────────────────────
  const [urlMenu, setUrlMenu] = useState<{ url: string; x: number; y: number } | null>(null);
  const urlMenuRef = useRef<HTMLDivElement>(null);

  // Intercept right-click on <a> tags inside the markdown container
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const anchor = target.closest("a");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href) return;

      e.preventDefault();
      e.stopPropagation();
      setUrlMenu({ url: href, x: e.clientX, y: e.clientY });
    };

    container.addEventListener("contextmenu", handleContextMenu);
    return () => container.removeEventListener("contextmenu", handleContextMenu);
  }, []);

  // Close URL menu on outside click
  useEffect(() => {
    if (!urlMenu) return;
    const handleClick = (e: MouseEvent) => {
      if (urlMenuRef.current && !urlMenuRef.current.contains(e.target as Node)) {
        setUrlMenu(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setUrlMenu(null);
    };
    document.addEventListener("mousedown", handleClick, true);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick, true);
      document.removeEventListener("keydown", handleKey);
    };
  }, [urlMenu]);

  const handleUrlOpen = useCallback(() => {
    if (urlMenu) window.open(urlMenu.url, "_blank", "noopener,noreferrer");
    setUrlMenu(null);
  }, [urlMenu]);

  const handleUrlCopy = useCallback(() => {
    if (urlMenu) {
      navigator.clipboard.writeText(urlMenu.url).catch(() => {});
      showToast(`Copied: ${urlMenu.url}`);
    }
    setUrlMenu(null);
  }, [urlMenu]);

  return (
    <div ref={containerRef}>
      <Streamdown
        className={classes.markdown}
        mode={isStreaming ? "streaming" : "static"}
        animated={animated}
        controls={controls}
        mermaid={mermaidOpts}
        plugins={plugins}
        linkSafety={linkSafety}
      >
        {processedContent}
      </Streamdown>

      {urlMenu && createPortal(
        <div
          ref={urlMenuRef}
          className={classes.urlContextMenu}
          style={{ top: urlMenu.y, left: urlMenu.x }}
        >
          <button
            type="button"
            className={classes.urlMenuItem}
            onClick={handleUrlOpen}
          >
            <IconExternalLink size={13} />
            <span>Open URL</span>
          </button>
          <button
            type="button"
            className={classes.urlMenuItem}
            onClick={handleUrlCopy}
          >
            <IconCopy size={13} />
            <span>Copy URL</span>
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
