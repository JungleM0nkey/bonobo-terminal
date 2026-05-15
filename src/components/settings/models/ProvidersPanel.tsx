import { Tabs } from "@bonobo/ui";
import { IconCloud, IconCpu } from "@tabler/icons-react";
import { ModelPanel } from "./ModelPanel.js";
import classes from "./ProvidersPanel.module.css";

export type ProviderTab = "local" | "remote";

interface ProvidersPanelProps {
  /** Which sub-tab is active. Driven by the parent so the value participates
   *  in the drawer's `lastSettingsTab` persistence flow. */
  activeTab: ProviderTab;
  onChange: (next: ProviderTab) => void;
}

/**
 * Local / Remote sub-tab shell for the Providers settings panel. Mirrors the
 * Network tab's `<Tabs variant="subtle">` chrome.
 *
 * Unlike Network we deliberately don't introduce an inner scroll container —
 * `<ModelPanel>` is the same content shape in both sub-tabs, so the outer
 * `.content` element (where `<OverflowPillAffordance>` is mounted) stays the
 * single scroller. This keeps the pill's scroll target aligned with its
 * measurement target.
 */
export function ProvidersPanel({ activeTab, onChange }: ProvidersPanelProps) {
  return (
    <Tabs
      value={activeTab}
      onChange={(v) => {
        if (v === "local" || v === "remote") onChange(v);
      }}
      variant="subtle"
    >
      <Tabs.List>
        <Tabs.Tab value="local" leftSection={<IconCpu size={12} />}>
          Local
        </Tabs.Tab>
        <Tabs.Tab value="remote" leftSection={<IconCloud size={12} />}>
          Remote
        </Tabs.Tab>
      </Tabs.List>

      <Tabs.Panel value="local" className={classes.tabPanel}>
        <ModelPanel mode="local" />
      </Tabs.Panel>

      <Tabs.Panel value="remote" className={classes.tabPanel}>
        <ModelPanel mode="remote" />
      </Tabs.Panel>
    </Tabs>
  );
}
