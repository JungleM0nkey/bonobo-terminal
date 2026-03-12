import { lazy, Suspense, useEffect, useState } from "react";
import { Tabs, Loader, Text, ActionIcon, Tooltip, Group } from "@mantine/core";
import { IconTerminal, IconTopologyStar3, IconPlus, IconMessages, IconSettings, IconDownload } from "@tabler/icons-react";
import { useAppStore } from "../../stores/appStore";
import { apiFetch } from "../../services/api";
import { storageService } from "../../services/storageService";
import { ThemeToggle } from "../settings/ThemeToggle";
import type { DistroId } from "../terminal/distroIcons";
import classes from "./RightPanel.module.css";

const TerminalView = lazy(() =>
  import("../terminal/Terminal").then((m) => ({ default: m.TerminalView })),
);
const KnowledgeMapView = lazy(() =>
  import("../knowledge-map/KnowledgeMapView").then((m) => ({
    default: m.KnowledgeMapView,
  })),
);
const DownloadsView = lazy(() =>
  import("../downloads/DownloadsView").then((m) => ({
    default: m.DownloadsView,
  })),
);

export function RightPanel() {
  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const toggleSettings = useAppStore((s) => s.toggleSettings);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const addConversation = useAppStore((s) => s.addConversation);
  const setActiveConversation = useAppStore((s) => s.setActiveConversation);
  const [localDistro, setLocalDistro] = useState<DistroId>("unknown");

  useEffect(() => {
    apiFetch("/api/system/distro")
      .then((r) => r.json())
      .then((data: { distro: string }) => {
        setLocalDistro((data.distro as DistroId) || "unknown");
      })
      .catch(() => {});
  }, []);

  const handleNewChat = () => {
    const id = crypto.randomUUID();
    const now = Date.now();
    const conv = {
      id,
      title: "New Chat",
      model: "",
      cwd: "",
      messages: [] as never[],
      createdAt: now,
      updatedAt: now,
    };
    addConversation(conv);
    setActiveConversation(id);
    storageService.saveConversation(conv);
  };

  const placeholder = (msg: string) => (
    <div className={classes.placeholder}>
      <Text c="dimmed" size="sm">{msg}</Text>
    </div>
  );

  const loader = (
    <div className={classes.placeholder}>
      <Loader size="sm" />
    </div>
  );

  return (
    <Tabs defaultValue="terminal" classNames={{ root: classes.root, panel: classes.tabPanel }}>
      <Tabs.List className={classes.tabList}>
        <Tabs.Tab value="terminal" leftSection={<IconTerminal size={14} />} className={classes.tab}>
          Terminal
        </Tabs.Tab>
        <Tabs.Tab value="knowledge" leftSection={<IconTopologyStar3 size={14} />} className={classes.tab}>
          Knowledge
        </Tabs.Tab>
        <Tabs.Tab value="downloads" leftSection={<IconDownload size={14} />} className={classes.tab}>
          Downloads
        </Tabs.Tab>
        <Group gap={4} ml="auto" className={classes.actions}>
          <Tooltip label="New chat">
            <ActionIcon variant="subtle" size="sm" aria-label="New chat" onClick={handleNewChat}>
              <IconPlus size={15} stroke={1.5} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Chats">
            <ActionIcon variant="subtle" size="sm" aria-label="Chats" onClick={toggleSidebar}>
              <IconMessages size={15} stroke={1.5} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Settings">
            <ActionIcon variant="subtle" size="sm" aria-label="Settings" onClick={toggleSettings}>
              <IconSettings size={15} stroke={1.5} />
            </ActionIcon>
          </Tooltip>
          <ThemeToggle />
        </Group>
      </Tabs.List>

      <Tabs.Panel value="terminal">
        {activeConversationId ? (
          <Suspense fallback={loader}>
            <TerminalView
              key={activeConversationId}
              conversationId={activeConversationId}
              distro={localDistro}
            />
          </Suspense>
        ) : (
          placeholder("Terminal will appear here once a conversation starts.")
        )}
      </Tabs.Panel>

      <Tabs.Panel value="knowledge">
        <Suspense fallback={loader}>
          <KnowledgeMapView />
        </Suspense>
      </Tabs.Panel>

      <Tabs.Panel value="downloads">
        <Suspense fallback={loader}>
          <DownloadsView />
        </Suspense>
      </Tabs.Panel>
    </Tabs>
  );
}
