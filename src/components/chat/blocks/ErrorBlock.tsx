import { useCallback } from "react";
import { ErrorBlock as BaseErrorBlock } from "@bonobo/ui";
import { apiFetch } from "../../../services/api";
import { useConversationStore } from "../../../stores/conversationStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useDownloadStore } from "../../../stores/downloadStore.js";

interface ErrorBlockProps {
  message: string;
}

export function ErrorBlock({ message }: ErrorBlockProps) {
  const activeConversationId = useConversationStore((s) => s.activeConversationId);

  const handleDump = useCallback(async () => {
    if (!activeConversationId) return;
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
    if (useSettingsStore.getState().isTabVisible("downloads")) {
      useUIStore.getState().setActiveRightTab("downloads");
    }
  }, [activeConversationId]);

  return (
    <BaseErrorBlock
      message={message}
      conversationId={activeConversationId ?? undefined}
      onDebugDump={activeConversationId ? handleDump : undefined}
    />
  );
}
