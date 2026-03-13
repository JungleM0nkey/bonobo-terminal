import { useCallback, useEffect, useMemo } from "react";
import { Streamdown } from "streamdown";
import type { MermaidConfig } from "mermaid";
import "streamdown/styles.css";
import classes from "./StreamingMarkdown.module.css";

const MERMAID_CONFIG: MermaidConfig = {
  theme: "dark",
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
    navigator.clipboard.writeText(url);
    onClose();
  }, [url, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className={classes.linkOverlay} onClick={onClose}>
      <div className={classes.linkCard} onClick={(e) => e.stopPropagation()}>
        <div className={classes.linkUrl}>{url}</div>
        <div className={classes.linkActions}>
          <button className={classes.linkBtn} onClick={handleCopy}>
            copy
          </button>
          <button className={classes.linkBtn} onClick={onClose}>
            cancel
          </button>
          <button className={`${classes.linkBtn} ${classes.linkBtnOpen}`} onClick={onConfirm}>
            open
          </button>
        </div>
      </div>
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
  const mermaidOpts = useMemo(() => ({ config: MERMAID_CONFIG }), []);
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
      mermaid: { download: true, copy: true, fullscreen: true, panZoom: true },
    }),
    []
  );
  const animated = useMemo(
    () => (isStreaming ? { animation: "fadeIn" as const, duration: 150 } : false),
    [isStreaming]
  );

  return (
    <Streamdown
      className={classes.markdown}
      mode={isStreaming ? "streaming" : "static"}
      animated={animated}
      controls={controls}
      mermaid={mermaidOpts}
      linkSafety={linkSafety}
    >
      {content}
    </Streamdown>
  );
}
