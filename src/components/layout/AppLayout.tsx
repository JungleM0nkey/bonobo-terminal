import { AppShell } from "@bonobo/ui";
import { PanelGroup, Panel, PanelResizeHandle } from "react-resizable-panels";
import { AuthRequiredBanner } from "./shell/AuthRequiredBanner";
import { BootstrapEffects } from "./shell/BootstrapEffects";
import { FloatingWindowsHost } from "./shell/FloatingWindowsHost";
import { useGlobalShortcuts } from "./shell/useGlobalShortcuts";
import { ChatPanel } from "./chat-panel/ChatPanel";
import { RightPanel } from "./right-panel/RightPanel";
import { StatusBar } from "./status-bar/StatusBar";
import { SettingsDrawer } from "../settings/SettingsDrawer";
import { UserAvatarPicker } from "../shared/userAvatars/UserAvatarPicker";
import { useUIStore } from "../../stores/uiStore.js";
import classes from "./AppLayout.module.css";

export function AppLayout() {
  useGlobalShortcuts();
  const userAvatarPickerOpen = useUIStore((s) => s.userAvatarPickerOpen);
  const closeUserAvatarPicker = useUIStore((s) => s.closeUserAvatarPicker);

  return (
    <AppShell footer={{ height: 32 }} padding={0}>
      <SettingsDrawer />
      <UserAvatarPicker opened={userAvatarPickerOpen} onClose={closeUserAvatarPicker} />
      <BootstrapEffects />
      <FloatingWindowsHost />

      <AppShell.Main className={classes.main}>
        <AuthRequiredBanner />
        <PanelGroup direction="horizontal" autoSaveId="main-layout">
          <Panel defaultSize={50} minSize={30}>
            <div data-panel-id="left" style={{ height: "100%" }}>
              <ChatPanel />
            </div>
          </Panel>
          <PanelResizeHandle className={classes.resizeHandle} />
          <Panel defaultSize={50} minSize={20}>
            <div data-panel-id="right" style={{ height: "100%" }}>
              <RightPanel />
            </div>
          </Panel>
        </PanelGroup>
      </AppShell.Main>

      <AppShell.Footer className={classes.footer}>
        <StatusBar />
      </AppShell.Footer>
    </AppShell>
  );
}
