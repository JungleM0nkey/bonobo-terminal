import { useCallback, useState } from "react";
import { IconAlertTriangle, IconCopy, IconCheck, IconFileAnalytics, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useDownloadStore } from "../../stores/downloadStore.js";
import classes from "./ErrorBlock.module.css";

interface ErrorBlockProps {
  message: string;
}

export function ErrorBlock({ message }: ErrorBlockProps) {
  const [copied, setCopied] = useState(false);
  const [dumpStatus, setDumpStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [expanded, setExpanded] = useState(false);
  const activeConversationId = useConversationStore((s) => s.activeConversationId);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(message).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [message]);

  const handleDump = useCallback(async () => {
    if (!activeConversationId) return;
    setDumpStatus("loading");
    try {
      const conv = useConversationStore.getState().conversations.get(activeConversationId);
      const res = await apiFetch(`/api/chat/${activeConversationId}/debug-dump`, {
        method: "POST",
        body: JSON.stringify({ messages: conv?.messages ?? [] }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const result = await res.json();

      useDownloadStore.getState().addDownload({
        id: result.downloadId,
        url: `debug-dump://${activeConversationId}`,
        filename: result.filename,
        status: "complete",
        downloaded: result.totalBytes,
        total: result.totalBytes,
        speed: 0,
        percent: 100,
        path: result.path,
      });

      setDumpStatus("done");
      useUIStore.getState().setActiveRightTab("downloads");
      setTimeout(() => setDumpStatus("idle"), 2000);
    } catch {
      setDumpStatus("error");
      setTimeout(() => setDumpStatus("idle"), 2000);
    }
  }, [activeConversationId]);

  return (
    <div className={classes.root}>
      <div className={classes.header}>
        <IconAlertTriangle size={13} stroke={1.5} className={classes.icon} />
        <span className={classes.label}>Error</span>
        <span className={classes.message}>{message}</span>
      </div>
      <div className={classes.actions}>
        <button className={classes.btn} onClick={handleCopy} title="Copy error">
          {copied ? <IconCheck size={12} stroke={1.5} /> : <IconCopy size={12} stroke={1.5} />}
          {copied ? "Copied" : "Copy"}
        </button>
        {activeConversationId && (
          <button
            className={classes.btn}
            onClick={handleDump}
            disabled={dumpStatus === "loading"}
            title="Download debug dump"
          >
            <IconFileAnalytics size={12} stroke={1.5} />
            {dumpStatus === "loading" ? "Saving..." : dumpStatus === "done" ? "Saved" : "Debug dump"}
          </button>
        )}
        <button
          className={classes.btn}
          onClick={() => setExpanded((v) => !v)}
          title={expanded ? "Hide details" : "Show details"}
        >
          {expanded ? <IconChevronUp size={12} stroke={1.5} /> : <IconChevronDown size={12} stroke={1.5} />}
          Details
        </button>
      </div>
      {expanded && (
        <div className={classes.details}>
          <div className={classes.detailRow}>
            <span className={classes.detailLabel}>Error</span>
            <span className={classes.detailValue}>{message}</span>
          </div>
          <div className={classes.detailRow}>
            <span className={classes.detailLabel}>Time</span>
            <span className={classes.detailValue}>{new Date().toLocaleTimeString()}</span>
          </div>
          <div className={classes.detailRow}>
            <span className={classes.detailLabel}>Conversation</span>
            <span className={classes.detailValue}>{activeConversationId ?? "—"}</span>
          </div>
        </div>
      )}
    </div>
  );
}
