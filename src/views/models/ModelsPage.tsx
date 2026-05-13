import { useEffect, useState } from "react";
import { Tabs } from "@bonobo/ui";
import {
  IconSearch,
  IconDeviceDesktopAnalytics,
  IconRefresh,
  IconCloud,
} from "@tabler/icons-react";
import { BrowseTab } from "./BrowseTab.js";
import { InstalledTab } from "./InstalledTab.js";
import { UpdatesTab } from "./UpdatesTab.js";
import { RemoteTab } from "./RemoteTab.js";
import { HFTokenPrompt } from "./components/HFTokenPrompt.js";
import { MmprojPrompt } from "./components/MmprojPrompt.js";
import { ShapeDriftBanner } from "./components/ShapeDriftBanner.js";
import { SearchErrorBanner } from "./components/SearchErrorBanner.js";
import { useModelsStore } from "../../stores/modelsStore.js";
import { useRemoteModelsStore } from "../../stores/remoteModelsStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useModelDownloads } from "./hooks/useModelDownloads.js";
import classes from "./ModelsPage.module.css";

export function ModelsPage() {
  useModelDownloads();

  const [tab, setTab] = useState<string>("browse");
  // When the Settings drawer's "Configure" affordance fires, the uiStore
  // stashes the target provider id. Snap into the Remote tab so RemoteTab
  // can read the same signal and filter + scroll to that provider.
  const modelsRemoteFocusProvider = useUIStore(
    (s) => s.modelsRemoteFocusProvider,
  );
  useEffect(() => {
    if (modelsRemoteFocusProvider) setTab("remote");
  }, [modelsRemoteFocusProvider]);
  const installedCount = useModelsStore((s) => s.installed.length);
  const updatesCount = useModelsStore((s) => s.updates.filter((u) => u.hasUpdate).length);
  const remoteEnabledCount = useRemoteModelsStore((s) => s.enabled.length);
  const pendingMmprojPrompt = useModelsStore((s) => s.pendingMmprojPrompt);
  const resolveMmprojPrompt = useModelsStore((s) => s.resolveMmprojPrompt);
  const dismissMmprojPrompt = useModelsStore((s) => s.dismissMmprojPrompt);

  return (
    <div className={classes.page}>
      <ShapeDriftBanner />
      <SearchErrorBanner />
      <Tabs
        value={tab}
        onChange={(v) => setTab(v)}
        variant="subtle"
        className={classes.tabs}
      >
        <Tabs.List>
          <Tabs.Tab value="browse" leftSection={<IconSearch size={12} />}>
            Browse
          </Tabs.Tab>
          <Tabs.Tab value="installed" leftSection={<IconDeviceDesktopAnalytics size={12} />}>
            Installed{installedCount > 0 ? ` (${installedCount})` : ""}
          </Tabs.Tab>
          <Tabs.Tab value="updates" leftSection={<IconRefresh size={12} />}>
            Updates{updatesCount > 0 ? ` (${updatesCount})` : ""}
          </Tabs.Tab>
          <Tabs.Tab value="remote" leftSection={<IconCloud size={12} />}>
            Remote{remoteEnabledCount > 0 ? ` (${remoteEnabledCount})` : ""}
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="browse" className={classes.panel}>
          <BrowseTab />
        </Tabs.Panel>
        <Tabs.Panel value="installed" className={classes.panel}>
          <InstalledTab />
        </Tabs.Panel>
        <Tabs.Panel value="updates" className={classes.panel}>
          <UpdatesTab />
        </Tabs.Panel>
        <Tabs.Panel value="remote" className={classes.panel}>
          <RemoteTab />
        </Tabs.Panel>
      </Tabs>
      <HFTokenPrompt />
      {pendingMmprojPrompt && (
        <MmprojPrompt
          prompt={pendingMmprojPrompt}
          onResolve={(include) => void resolveMmprojPrompt(include)}
          onDismiss={dismissMmprojPrompt}
        />
      )}
    </div>
  );
}
