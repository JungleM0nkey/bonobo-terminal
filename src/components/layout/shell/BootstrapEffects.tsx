import { useEffect } from "react";
import { useLlamaStatus } from "../../../hooks/useLlamaStatus";
import { usePresetSync } from "../../../hooks/usePresetSync";
import { useModelPortalEvents } from "../../../hooks/useModelPortalEvents";
import { apiFetch } from "../../../services/api";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useModelsStore } from "../../../stores/modelsStore.js";

// One-shot bootstrap side effects mounted at the app shell. Renders nothing.
// Centralises the global subscriptions (llama status, preset sync, model
// portal events) and seed fetches (whoami, local presets) so AppLayout
// stays purely structural.
export function BootstrapEffects() {
  const authToken = useSettingsStore((s) => s.authToken);
  useLlamaStatus(authToken);
  usePresetSync(authToken);
  useModelPortalEvents();

  // Fetch terminal username once at startup.
  useEffect(() => {
    apiFetch("/api/system/whoami")
      .then((r) => r.json())
      .then((d) => { if (d.user) useSettingsStore.getState().setUsername(d.user); })
      .catch(() => {});
  }, []);

  // Bootstrap the local-presets store at app start and refresh on every
  // preset-change signal (auto-registration, swap, deletion). Single-source
  // ownership avoids the duplicate fetches we used to trigger from
  // useModelPanelState + usePresetForRepo independently.
  const presetChangedSeq = useUIStore((s) => s.presetChangedSeq);
  useEffect(() => {
    void useModelsStore.getState().loadPresets();
  }, [presetChangedSeq]);

  return null;
}
