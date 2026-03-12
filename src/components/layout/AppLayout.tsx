import { AppShell, Drawer } from "@mantine/core";
import { PanelGroup, Panel, PanelResizeHandle } from "react-resizable-panels";
import { ChatPanel } from "./ChatPanel";
import { RightPanel } from "./RightPanel";
import { StatusBar } from "./StatusBar";
import { SettingsDrawer } from "../settings/SettingsDrawer";
import { ChatSidebar } from "../chat/ChatSidebar";
import { useAppStore } from "../../stores/appStore";
import classes from "./AppLayout.module.css";

export function AppLayout() {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);

  return (
    <AppShell footer={{ height: 32 }} padding={0}>
      <SettingsDrawer />
      <Drawer
        opened={sidebarOpen}
        onClose={toggleSidebar}
        title="Chats"
        position="left"
        size="sm"
      >
        <ChatSidebar />
      </Drawer>

      <AppShell.Main className={classes.main}>
        <PanelGroup direction="horizontal" autoSaveId="main-layout">
          <Panel defaultSize={50} minSize={30}>
            <ChatPanel />
          </Panel>
          <PanelResizeHandle className={classes.resizeHandle} />
          <Panel defaultSize={50} minSize={20}>
            <RightPanel />
          </Panel>
        </PanelGroup>
      </AppShell.Main>

      <AppShell.Footer className={classes.footer}>
        <StatusBar />
      </AppShell.Footer>
    </AppShell>
  );
}
