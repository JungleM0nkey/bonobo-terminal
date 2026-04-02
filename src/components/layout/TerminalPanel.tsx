import { lazy, Suspense, useEffect, useState } from "react";
import { Loader, Text } from "@mantine/core";
import { useConversationStore } from "../../stores/conversationStore.js";
import { apiFetch } from "../../services/api";
import type { DistroId } from "../terminal/distroIcons";
import classes from "./TerminalPanel.module.css";

const TerminalView = lazy(() =>
  import("../terminal/Terminal").then((m) => ({ default: m.TerminalView }))
);

export function TerminalPanel() {
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const [localDistro, setLocalDistro] = useState<DistroId>("unknown");

  useEffect(() => {
    apiFetch("/api/system/distro")
      .then((r) => r.json())
      .then((data: { distro: string }) => {
        setLocalDistro((data.distro as DistroId) || "unknown");
      })
      .catch(() => {});
  }, []);

  return (
    <div className={classes.root}>
      {activeConversationId ? (
        <Suspense fallback={<div className={classes.placeholder}><Loader size="sm" /></div>}>
          <TerminalView key={activeConversationId} conversationId={activeConversationId} distro={localDistro} />
        </Suspense>
      ) : (
        <div className={classes.placeholder}>
          <Text c="dimmed" size="sm">
            Terminal will appear here once a conversation starts.
          </Text>
        </div>
      )}
    </div>
  );
}
