import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconExternalLink, IconCopy, IconX } from "@tabler/icons-react";
import { Streamdown } from "streamdown";
import type { DiagramPlugin } from "streamdown";
import type { MermaidConfig } from "mermaid";
import { useMermaidToolbar } from "./useMermaidToolbar";
import { useCodeBlockEnhancements } from "./useCodeBlockEnhancements";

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
import { ModalPortal } from "../ModalPortal";
import classes from "./StreamingMarkdown.module.css";
import { preprocessMermaid } from "./mermaidSanitizer";
import { normalizeMarkdown, autolinkUrls } from "./markdownNormalizer";
import { shikiPlugin } from "./shikiHighlighter";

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

function LinkConfirmModal({ isOpen, onClose, onConfirm, url }: LinkModalProps & { onToast?: (msg: string) => void }) {
  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(url).catch(() => {});
    onClose();
  }, [url, onClose]);

  return (
    <ModalPortal open={isOpen} onClose={onClose}>
      <div className={classes.linkModal}>
        <div className={classes.linkModalHeader}>
          <span className={classes.linkModalTitle}>Open link</span>
          <button type="button" className={classes.linkModalClose} onClick={onClose}>
            <IconX size={12} />
          </button>
        </div>
        <div className={classes.linkModalBody}>
          <div className={classes.linkUrl}>{url}</div>
        </div>
        <div className={classes.linkModalActions}>
          <button type="button" className={classes.linkModalBtn} onClick={handleCopy}>Copy URL</button>
          <button type="button" className={classes.linkModalBtn} onClick={onClose}>Cancel</button>
          <button type="button" className={classes.linkModalBtnPrimary} onClick={onConfirm}>Open</button>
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
          <button className={classes.linkBtn} onClick={retry}>retry</button>
          <button className={classes.linkBtn} onClick={() => setShowSource((s) => !s)}>
            {showSource ? "hide source" : "show source"}
          </button>
          <button className={classes.linkBtn} onClick={handleCopy}>copy source</button>
        </div>
      </div>
      <div className={classes.mermaidErrorMsg}>{error}</div>
      {showSource && (
        <pre className={classes.mermaidErrorSource}><code>{chart}</code></pre>
      )}
    </div>
  );
}

export interface StreamingMarkdownProps {
  content: string;
  isStreaming?: boolean;
  /** Callback when "Open in panel" is clicked on a mermaid diagram. */
  onOpenDiagram?: (svgHtml: string) => void;
  /** Current code word-wrap state for code block enhancements. */
  codeWordWrap?: boolean;
  /** Callback to send shell code to a terminal. */
  sendToTerminal?: ((data: string) => void) | null;
  /** Callback for toast/notification messages. */
  onToast?: (msg: string) => void;
}

export function StreamingMarkdown({
  content,
  isStreaming = false,
  onOpenDiagram,
  codeWordWrap = false,
  sendToTerminal,
  onToast,
}: StreamingMarkdownProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [mermaidReady, setMermaidReady] = useState(() => mermaidInstance !== null);

  useEffect(() => {
    if (!mermaidInstance) {
      getMermaid().then(() => setMermaidReady(true));
    }
  }, []);

  const processedContent = useMemo(
    () => {
      const normalized = autolinkUrls(normalizeMarkdown(content));
      return isStreaming ? normalized : preprocessMermaid(normalized);
    },
    [content, isStreaming],
  );

  useMermaidToolbar({ containerRef, processedContent, onOpenDiagram });
  useCodeBlockEnhancements({ containerRef, processedContent, codeWordWrap, sendToTerminal, onToast });

  const mermaidOpts = useMemo(() => ({
    config: MERMAID_CONFIG,
    errorComponent: MermaidErrorFallback,
  }), []);

  const mermaidPlugin: DiagramPlugin = useMemo(() => ({
    name: "mermaid" as const,
    type: "diagram" as const,
    language: "mermaid",
    getMermaid: (config?: MermaidConfig) => {
      if (!mermaidInstance) throw new Error("Mermaid not loaded");
      mermaidInstance.initialize({ startOnLoad: false, ...MERMAID_CONFIG, ...config });
      return mermaidInstance;
    },
  }), [mermaidReady]);

  const linkSafety = useMemo(() => ({
    enabled: true,
    renderModal: (props: LinkModalProps) => <LinkConfirmModal {...props} />,
  }), []);

  const controls = useMemo(() => ({
    table: { copy: true, download: false, fullscreen: false },
    code: false,
    mermaid: false,
  }), []);

  const animated = useMemo(
    () => (isStreaming ? { animation: "fadeIn" as const, duration: 150 } : false),
    [isStreaming]
  );

  const plugins = useMemo(() => ({
    code: shikiPlugin,
    ...(isStreaming || !mermaidReady ? {} : { mermaid: mermaidPlugin }),
  }), [isStreaming, mermaidReady, mermaidPlugin]);

  const [urlMenu, setUrlMenu] = useState<{ url: string; x: number; y: number } | null>(null);
  const urlMenuRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!urlMenu) return;
    const handleClick = (e: MouseEvent) => {
      if (urlMenuRef.current && !urlMenuRef.current.contains(e.target as Node)) setUrlMenu(null);
    };
    const handleKey = (e: KeyboardEvent) => { if (e.key === "Escape") setUrlMenu(null); };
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
      onToast?.(`Copied: ${urlMenu.url}`);
    }
    setUrlMenu(null);
  }, [urlMenu, onToast]);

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
        <div ref={urlMenuRef} className={classes.urlContextMenu} style={{ top: urlMenu.y, left: urlMenu.x }}>
          <button type="button" className={classes.urlMenuItem} onClick={handleUrlOpen}>
            <IconExternalLink size={13} /><span>Open URL</span>
          </button>
          <button type="button" className={classes.urlMenuItem} onClick={handleUrlCopy}>
            <IconCopy size={13} /><span>Copy URL</span>
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
