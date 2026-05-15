/**
 * Capabilities settings tab. Renders one `<CapabilityRow>` per declared
 * capability (10 total: vision, summarize, summarize.fast, embed, research,
 * vector-store, search-index, web-fetch, video-gen, media-download).
 *
 * Data source: `useCapabilities()` (wraps `/api/capabilities`) + `useHosts()`
 * (host catalog feeds the row's host+provider picker). Binding mutations go
 * through the hook's `setBinding`/`clearBinding`, which re-fetches on success.
 *
 * Will be wired into the Settings drawer's left rail in PD-11.
 */
import { useCapabilities } from "../../../hooks/hosts/useCapabilities.js";
import { useHosts } from "../../../hooks/hosts/useHosts.js";
import { SettingsSkeleton } from "../shared/SettingsSkeleton.js";
import { CapabilityRow } from "./CapabilityRow.js";
import classes from "./CapabilitiesPanel.module.css";

export function CapabilitiesPanel() {
  const { capabilities, loading, setBinding, clearBinding } = useCapabilities();
  const { hosts } = useHosts();

  if (loading) {
    return <SettingsSkeleton label="Loading capabilities" />;
  }

  const bound = capabilities.filter((c) => c.bound);
  const online = capabilities.filter((c) => c.status === "online");
  const circuitOpen = capabilities.filter((c) => c.status === "circuit-open");

  return (
    <div className={classes.root}>
      <header className={classes.summary}>
        {bound.length}/{capabilities.length} capabilities bound ·{" "}
        {online.length} online
        {circuitOpen.length > 0 && ` · ${circuitOpen.length} circuit open`}
      </header>
      <div className={classes.rows}>
        {capabilities.map((cap) => (
          <CapabilityRow
            key={cap.capability}
            capability={cap}
            hosts={hosts}
            onSetBinding={(b) => setBinding(cap.capability, b)}
            onClearBinding={() => clearBinding(cap.capability)}
          />
        ))}
      </div>
    </div>
  );
}
