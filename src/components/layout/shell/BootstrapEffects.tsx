import { useEffect } from "react";
import { useLlamaStatus } from "../../../hooks/models/useLlamaStatus";
import { usePresetSync } from "../../../hooks/models/usePresetSync";
import { useModelPortalEvents } from "../../../hooks/modelPortal/useModelPortalEvents";
import { useResponseNotification } from "../../../hooks/system/useResponseNotification";
import { apiFetch } from "../../../services/api";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { useConversationStore } from "../../../stores/conversationStore.js";
import { useProjectScriptsStore } from "../../../stores/projectScriptsStore.js";
import { useServerConfigStore } from "../../../stores/serverConfigStore.js";

// One-shot bootstrap side effects mounted at the app shell. Renders nothing.
// Centralises the global subscriptions (llama status, preset sync, model
// portal events) and seed fetches (whoami, local presets) so AppLayout
// stays purely structural.
export function BootstrapEffects() {
  const authToken = useSettingsStore((s) => s.authToken);
  useLlamaStatus(authToken);
  usePresetSync(authToken);
  useModelPortalEvents();
  useResponseNotification();

  // Fetch terminal username once at startup. Gated on authToken so we
  // don't fire a 401-bound request on first launch / after token rejection;
  // the effect re-runs as soon as the user enters a valid token.
  useEffect(() => {
    if (!authToken) return;
    apiFetch("/api/system/whoami")
      .then((r) => r.json())
      .then((d) => { if (d.user) useSettingsStore.getState().setUsername(d.user); })
      .catch(() => {});
  }, [authToken]);

  // F4: read the server's MAX_ROUNDS ceiling/default once on auth-token
  // change so the Continue-CTA banner and conversation override clamp to
  // the actual env config instead of a hard-coded 30. Fails silent — the
  // store defaults already cover the no-network case.
  useEffect(() => {
    if (!authToken) return;
    void useServerConfigStore.getState().refresh();
  }, [authToken]);

  // Bootstrap the local-presets store at app start and refresh on every
  // preset-change signal (auto-registration, swap, deletion). Single-source
  // ownership avoids the duplicate fetches we used to trigger from
  // useModelPanelState + usePresetForRepo independently.
  const presetChangedSeq = useUIStore((s) => s.presetChangedSeq);
  useEffect(() => {
    if (!authToken) return;
    void useModelsStore.getState().loadPresets();
  }, [authToken, presetChangedSeq]);

  // Keep llama-server port in the global UI store so the always-mounted
  // profiles footer can render `:8080` next to the live status pill without
  // depending on ModelPanel being open. Re-fetched whenever llamaStatus
  // toggles (start/stop) since the port can change with a router-mode swap.
  const llamaStatus = useUIStore((s) => s.llamaStatus);
  useEffect(() => {
    if (!authToken) return;
    apiFetch("/api/llama/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.port === "number") useUIStore.getState().setLlamaPort(d.port);
      })
      .catch(() => {});
  }, [authToken, llamaStatus]);

  // Pre-load project scripts whenever the active conversation belongs to a
  // project. Lets the live-write trigger resolve a `write_file` path to a
  // scriptId on the first matching tool call (no fetch race).
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const projectsUpdatedSeq = useUIStore((s) => s.projectsUpdatedSeq);
  useEffect(() => {
    if (!activeConversationId) return;
    const conv = useConversationStore.getState().conversations.get(activeConversationId);
    const pid = conv?.projectId;
    if (!pid || pid === "none") return;
    void useProjectScriptsStore.getState().loadForProject(pid);
  }, [activeConversationId, projectsUpdatedSeq]);

  // Invalidate the project scripts cache when the project list bumps (covers
  // script add/remove/run that flip the index out-of-date).
  useEffect(() => {
    if (projectsUpdatedSeq === 0) return;
    const conv = useConversationStore.getState().conversations.get(
      useConversationStore.getState().activeConversationId ?? "",
    );
    const pid = conv?.projectId;
    if (!pid || pid === "none") return;
    useProjectScriptsStore.getState().invalidate(pid);
    void useProjectScriptsStore.getState().loadForProject(pid);
  }, [projectsUpdatedSeq]);

  return null;
}
