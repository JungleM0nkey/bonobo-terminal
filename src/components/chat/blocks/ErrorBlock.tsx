import { useCallback } from "react";
import { ErrorBlock as BaseErrorBlock } from "@bonobo/ui";
import { apiFetch } from "../../../services/api";
import { useConversationStore } from "../../../stores/conversationStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useDownloadStore } from "../../../stores/downloadStore.js";

interface ErrorBlockProps {
  message: string;
}

export function ErrorBlock({ message }: ErrorBlockProps) {
  const activeConversationId = useConversationStore((s) => s.activeConversationId);

  const handleDump = useCallback(async () => {
    if (!activeConversationId) return;
    // Phase D2: messages live on activeMessages (top-level store field), not
    // on the conv meta entry.
    const messages = useConversationStore.getState().activeMessages;
    const res = await apiFetch(`/api/chat/${activeConversationId}/debug-dump`, {
      method: "POST",
      body: JSON.stringify({ messages }),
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
    useUIStore.getState().setActiveRightTab("downloads");
    useUIStore.getState().highlightDownload(result.downloadId);
  }, [activeConversationId]);

  return (
    <BaseErrorBlock
      message={message}
      conversationId={activeConversationId ?? undefined}
      onDebugDump={activeConversationId ? handleDump : undefined}
    />
  );
}
