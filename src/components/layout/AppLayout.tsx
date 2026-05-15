import { useEffect, useRef } from "react";
import { AppShell } from "@bonobo/ui";
import {
  PanelGroup,
  Panel,
  PanelResizeHandle,
  type ImperativePanelHandle,
} from "react-resizable-panels";
import { AuthRequiredBanner } from "./shell/AuthRequiredBanner";
import { BootstrapEffects } from "./shell/BootstrapEffects";
import { FloatingWindowsHost } from "./shell/FloatingWindowsHost";
import { useGlobalShortcuts } from "./shell/useGlobalShortcuts";
import { ChatPanel } from "./chat-panel/ChatPanel";
import { RightPanel } from "./right-panel/RightPanel";
import { StatusBar } from "./status-bar/StatusBar";
import { SettingsDrawer } from "../settings/SettingsDrawer";
import { UserAvatarPicker } from "../shared/userAvatars/UserAvatarPicker";
import { FirstRunOverlay } from "../onboarding/FirstRunOverlay.js";
import { useHosts } from "../../hooks/hosts/useHosts.js";
import { useOnboardingDismissed } from "../onboarding/useOnboardingDismissed.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import classes from "./AppLayout.module.css";

export function AppLayout() {
  useGlobalShortcuts();
  const userAvatarPickerOpen = useUIStore((s) => s.userAvatarPickerOpen);
  const closeUserAvatarPicker = useUIStore((s) => s.closeUserAvatarPicker);
  const chatPanelCollapsed = useUIStore((s) => s.chatPanelCollapsed);

  const { hosts, loading: hostsLoading } = useHosts();
  const authToken = useSettingsStore((s) => s.authToken);
  const { dismissed, ready } = useOnboardingDismissed(authToken);
  const showFirstRun =
    ready &&
    !hostsLoading &&
    !dismissed &&
    (hosts.length === 0 || !authToken);

  // Imperative handle on the left ChatPanel so callers can fully maximize
  // the right panel (3D Memory Graph "expand" button, etc.). The Panel is
  // marked `collapsible` so .collapse() actually goes to 0%.
  const chatPanelRef = useRef<ImperativePanelHandle | null>(null);
  useEffect(() => {
    const panel = chatPanelRef.current;
    if (!panel) return;
    if (chatPanelCollapsed) panel.collapse();
    else panel.expand();
  }, [chatPanelCollapsed]);

  return (
    <AppShell footer={{ height: 32 }} padding={0}>
      <SettingsDrawer />
      <UserAvatarPicker opened={userAvatarPickerOpen} onClose={closeUserAvatarPicker} />
      <BootstrapEffects />
      <FloatingWindowsHost />
      {showFirstRun && <FirstRunOverlay onDismiss={() => { /* re-render naturally on next effect tick */ }} />}

      <AppShell.Main className={classes.main}>
        <AuthRequiredBanner />
        <PanelGroup direction="horizontal" autoSaveId="main-layout">
          <Panel
            ref={chatPanelRef}
            defaultSize={50}
            minSize={30}
            collapsible
            collapsedSize={0}
          >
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
