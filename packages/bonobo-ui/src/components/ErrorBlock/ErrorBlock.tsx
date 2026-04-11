import { useCallback, useState } from "react";
import { IconAlertTriangle, IconCopy, IconCheck, IconFileAnalytics, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import classes from "./ErrorBlock.module.css";

export interface ErrorBlockProps {
  message: string;
  /** Optional callback for debug dump action. Button hidden if omitted. */
  onDebugDump?: () => Promise<void> | void;
  /** Optional conversation ID shown in details. */
  conversationId?: string;
  /** When the error occurred. Defaults to current time if omitted. */
  timestamp?: Date;
}

export function ErrorBlock({ message, onDebugDump, conversationId, timestamp }: ErrorBlockProps) {
  const [copied, setCopied] = useState(false);
  const [dumpStatus, setDumpStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [expanded, setExpanded] = useState(false);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(message).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [message]);

  const handleDump = useCallback(async () => {
    if (!onDebugDump) return;
    setDumpStatus("loading");
    try {
      await onDebugDump();
      setDumpStatus("done");
      setTimeout(() => setDumpStatus("idle"), 2000);
    } catch {
      setDumpStatus("error");
      setTimeout(() => setDumpStatus("idle"), 2000);
    }
  }, [onDebugDump]);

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
        {onDebugDump && (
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
            <span className={classes.detailValue}>{(timestamp ?? new Date()).toLocaleTimeString()}</span>
          </div>
          {conversationId && (
            <div className={classes.detailRow}>
              <span className={classes.detailLabel}>Conversation</span>
              <span className={classes.detailValue}>{conversationId}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
