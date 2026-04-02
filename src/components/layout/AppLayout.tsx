import { useEffect } from "react";
import { AppShell } from "@mantine/core";
import { PanelGroup, Panel, PanelResizeHandle } from "react-resizable-panels";
import { ChatPanel } from "./ChatPanel";
import { RightPanel } from "./RightPanel";
import { StatusBar } from "./StatusBar";
import { SettingsDrawer } from "../settings/SettingsDrawer";
import { useLlamaStatus } from "../../hooks/useLlamaStatus";
import { usePresetSync } from "../../hooks/usePresetSync";
import { apiFetch } from "../../services/api";
import { useSettingsStore } from "../../stores/settingsStore.js";
import classes from "./AppLayout.module.css";

export function AppLayout() {
  const authToken = useSettingsStore((s) => s.authToken);
  useLlamaStatus(authToken);
  usePresetSync(authToken);

  // Fetch terminal username once at startup
  useEffect(() => {
    apiFetch("/api/system/whoami")
      .then((r) => r.json())
      .then((d) => { if (d.user) useSettingsStore.getState().setUsername(d.user); })
      .catch(() => {});
  }, []);

  return (
    <AppShell footer={{ height: 32 }} padding={0}>
      <SettingsDrawer />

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
