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
import classes from "./StreamingMarkdown.module.css";
import { preprocessMermaid } from "./mermaidSanitizer";
import { normalizeMarkdown, autolinkUrls } from "./markdownNormalizer";
import { useAppStore } from "../../stores/appStore";

const showToast = (msg: string) => useAppStore.getState().showToast(msg);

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

  // Escape key to close
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div
      className={classes.linkModalOverlay}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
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
    </div>,
    document.body,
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
  const openDiagramPanel = useAppStore((s) => s.openDiagramPanel);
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
    () => (isStreaming || !mermaidReady ? {} : { mermaid: mermaidPlugin }),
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
