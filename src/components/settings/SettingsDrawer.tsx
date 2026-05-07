import { useEffect, useState, useRef, useCallback } from "react";
import { Alert, Drawer } from "@bonobo/ui";
import {
  IconCpu,
  IconServer,
  IconSettings,
  IconPlus,
  IconChevronDown,
  IconCloud,
  IconTools,
  IconVideo,
  IconBrain,
  IconDatabase,
} from "@tabler/icons-react";
import { ModelPanel } from "./models/ModelPanel";
import { ExternalSourceSettings } from "./knowledge/ExternalSourceSettings";
import { InfrastructureSettings } from "./infrastructure/InfrastructureSettings";
import { BuiltinToolsSection } from "./tools/BuiltinToolsSection";
import { ToolBudgetBar } from "./tools/ToolBudgetBar";
import { VideoModelSelector } from "./models/VideoModelSelector";
import { AgentsPanel } from "./agents/AgentsPanel";
import { GeneralSettingsTab } from "./GeneralSettingsTab";
import { KbPanel } from "./knowledge/KbPanel";
import { SettingSection, SettingSectionAddBtn } from "./SettingSection";
import { ProfilesFooter } from "./profiles/ProfilesFooter.js";
import { ProfilesModal } from "./profiles/ProfilesModal.js";
import { useUIStore, isSettingsTab, type SettingsTab } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useModelsStore } from "../../stores/modelsStore.js";
import { apiFetch } from "../../services/api.js";
import { useProfileSnapshot } from "../../hooks/useProfileSnapshot.js";
import classes from "./SettingsDrawer.module.css";

type TabDef = { id: SettingsTab; label: React.ReactNode; icon: React.ReactNode };

const INFERENCE_TABS: TabDef[] = [
  { id: "local", label: "Local", icon: <IconCpu size={13} /> },
  { id: "remote", label: "Remote", icon: <IconCloud size={13} /> },
];

const OTHER_TABS: TabDef[] = [
  { id: "toolbox", label: "Toolbox", icon: <IconTools size={14} /> },
  { id: "agents", label: "Agents", icon: <IconBrain size={14} /> },
  { id: "kb", label: "KB", icon: <IconDatabase size={14} /> },
  { id: "general", label: "General", icon: <IconSettings size={14} /> },
];

export function SettingsDrawer() {
  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const toggleSettings = useUIStore((s) => s.toggleSettings);
  // When the floating model-detail window is open we want the user to
  // interact with both the Settings drawer and the window simultaneously,
  // so we hide the Drawer's own scrim (z-index ~1000, sits above the FW).
  const modelDetailOpen = useModelsStore((s) => s.detailRepoId !== null);
  // Seed from persisted store so the drawer re-opens on the last-used tab.
  const [activeTab, setActiveTab] = useState<SettingsTab>(() => {
    const stored = useUIStore.getState().lastSettingsTab;
    return isSettingsTab(stored) ? stored : "local";
  });
  const settingsRequestedTab = useUIStore((s) => s.settingsRequestedTab);

  // Write-through wrapper — keeps activeTab in lock-step with the persisted store.
  const selectTab = useCallback((tab: SettingsTab) => {
    setActiveTab(tab);
    useUIStore.getState().setLastSettingsTab(tab);
  }, []);

  useEffect(() => {
    if (!settingsOpen || !settingsRequestedTab) return;

    // Special virtual key "providers" — auto-pick local/remote from the currently-active preset.
    if (settingsRequestedTab === "providers") {
      const ui = useUIStore.getState();
      const activeModelId = useSettingsStore.getState().model;
      let nextTab: SettingsTab;
      if (activeModelId) {
        nextTab = ui.presetIsRemote ? "remote" : "local";
      } else {
        // No active preset — fall back to the persisted tab when it's an inference tab.
        nextTab = ui.lastSettingsTab === "remote" ? "remote" : "local";
      }
      selectTab(nextTab);
    } else if (isSettingsTab(settingsRequestedTab)) {
      selectTab(settingsRequestedTab);
    } else {
      console.warn("[SettingsDrawer] Unknown settingsRequestedTab:", settingsRequestedTab);
    }
    useUIStore.setState({ settingsRequestedTab: null });
  }, [settingsOpen, settingsRequestedTab, selectTab]);

  const [inferenceDropdownOpen, setInferenceDropdownOpen] = useState(false);
  const inferenceRef = useRef<HTMLDivElement>(null);
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [infraModalOpen, setInfraModalOpen] = useState(false);
  const [activeTriggers, setActiveTriggers] = useState<string[]>([]);
  const [builtinToolsRefreshKey, setBuiltinToolsRefreshKey] = useState(0);

  // ── Config Profiles (Phase 4) ──────────────────────────────
  const [profilesModalOpened, setProfilesModalOpened] = useState(false);
  const [profiles, setProfiles] = useState<Array<{ id: string; name: string; description?: string; createdAt: string; updatedAt: string }>>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [defaultProfileId] = useState<string | null>(null);
  const [profileHasChanges, setProfileHasChanges] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<Awaited<ReturnType<typeof gatherSnapshot>> | null>(null);
  const { gatherSnapshot } = useProfileSnapshot();
  const settings = useSettingsStore();

  useEffect(() => {
    if (!savedSnapshot) return;
    const isChanged =
      settings.terminalTheme !== savedSnapshot.frontend.terminalTheme ||
      settings.terminalFontSize !== savedSnapshot.frontend.terminalFontSize ||
      settings.codeWordWrap !== savedSnapshot.frontend.codeWordWrap ||
      JSON.stringify(settings.hiddenTabs) !== JSON.stringify(savedSnapshot.frontend.hiddenTabs);
    setProfileHasChanges(isChanged);
  }, [settings.terminalTheme, settings.terminalFontSize, settings.codeWordWrap, settings.hiddenTabs, savedSnapshot]);

  const loadProfiles = useCallback(async () => {
    const data = await apiFetch("/api/profiles", { method: "GET" });
    if (data?.ok) {
      const body = await data.json();
      setProfiles(body);
    }
    const currentResp = await apiFetch("/api/profiles/current", { method: "GET" });
    if (currentResp?.ok) {
      const currentBody = await currentResp.json();
      setActiveProfileId(currentBody.activeProfileId ?? null);
    }
  }, []);

  useEffect(() => {
    if (settingsOpen && activeProfileId && !savedSnapshot) {
      gatherSnapshot().then(setSavedSnapshot);
    }
  }, [settingsOpen, activeProfileId, savedSnapshot]);

  const applyProfileToFrontend = useCallback(async (result: {
    frontend?: { terminalTheme?: string; terminalFontSize?: number; codeWordWrap?: boolean; hiddenTabs?: string[] };
    builtinTools?: string[];
    externalSources?: Array<{ id: string; type: string; url: string }>;
    infrastructure?: Array<{ id: string; type: string; host: string }>;
  }) => {
    if (result.frontend) {
      if (result.frontend.terminalTheme !== undefined) {
        settings.setTerminalTheme(result.frontend.terminalTheme);
      }
      if (result.frontend.terminalFontSize !== undefined) {
        settings.setTerminalFontSize(result.frontend.terminalFontSize);
      }
      if (result.frontend.codeWordWrap !== undefined) {
        settings.setCodeWordWrap(result.frontend.codeWordWrap);
      }
    }
    if (result.builtinTools) {
      const res = await apiFetch("/api/toolbox/builtin-tools", {
        method: "PUT",
        body: JSON.stringify({ builtinTools: result.builtinTools }),
      });
      if (!res.ok) {
        setProfileError("Profile restore partially failed: tool list could not be saved.");
      } else {
        setBuiltinToolsRefreshKey((k) => k + 1);
      }
    }
    if (result.externalSources) {
      await apiFetch("/api/mcp/sources", {
        method: "PUT",
        body: JSON.stringify({ externalSources: result.externalSources }),
      });
    }
    if (result.infrastructure) {
      await apiFetch("/api/infrastructure", {
        method: "PUT",
        body: JSON.stringify({ infrastructure: result.infrastructure }),
      });
    }
  }, [settings]);

  const handleLoadProfile = useCallback(async (id: string) => {
    const resp = await apiFetch(`/api/profiles/${id}/restore`, { method: "POST" });
    if (resp?.ok) {
      const result = await resp.json();
      await applyProfileToFrontend(result);
      const snapshot = await gatherSnapshot();
      setSavedSnapshot(snapshot);
      setProfileHasChanges(false);
    }
  }, [applyProfileToFrontend, gatherSnapshot]);

  const handleSaveProfile = useCallback(async (id: string, name: string) => {
    const snapshot = await gatherSnapshot();
    const resp = await apiFetch("/api/profiles", {
      method: "POST",
      body: JSON.stringify({ id, name, ...snapshot }),
    });
    if (resp?.ok) {
      await loadProfiles();
      setSavedSnapshot(snapshot);
      setProfileHasChanges(false);
    }
  }, [gatherSnapshot, loadProfiles]);

  const stubOnRestore = useCallback((id: string) => {
    handleLoadProfile(id);
  }, [handleLoadProfile]);

  const stubOnRename = useCallback(async (id: string, name: string) => {
    await apiFetch(`/api/profiles/${id}`, {
      method: "PUT",
      body: JSON.stringify({ name }),
    });
    await loadProfiles();
  }, [loadProfiles]);

  const stubOnDuplicate = useCallback(async (id: string) => {
    const resp = await apiFetch(`/api/profiles/${id}`, { method: "GET" });
    if (!resp?.ok) return;
    const profile = await resp.json();
    const newId = `${id}-copy-${Date.now()}`;
    await apiFetch("/api/profiles", {
      method: "POST",
      body: JSON.stringify({ ...profile, id: newId, name: `${profile.name} (Copy)` }),
    });
    await loadProfiles();
  }, [loadProfiles]);

  const stubOnDelete = useCallback(async (id: string) => {
    await apiFetch(`/api/profiles/${id}`, { method: "DELETE" });
    await loadProfiles();
  }, [loadProfiles]);

  const stubOnSetDefault = useCallback(async (id: string) => {
    await apiFetch("/api/profiles/current", {
      method: "PUT",
      body: JSON.stringify({ id }),
    });
    await loadProfiles();
  }, [loadProfiles]);

  const stubOnCreate = useCallback(async (name: string) => {
    setProfilesModalOpened(false);
    await handleSaveProfile(name, name);
    await apiFetch("/api/profiles/current", {
      method: "PUT",
      body: JSON.stringify({ id: name }),
    });
    await loadProfiles();
    await handleLoadProfile(name);
  }, [handleSaveProfile, loadProfiles, handleLoadProfile]);

  const isInferenceTab = activeTab === "local" || activeTab === "remote";
  const activeInferenceTab = INFERENCE_TABS.find((t) => t.id === activeTab) ?? INFERENCE_TABS[0];

  // Toggle scrollbar gutter only when content actually overflows. Without this,
  // `scrollbar-gutter: stable` reserves an 8px strip on every tab even when
  // there's nothing to scroll, which reads as dead space.
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [contentOverflowing, setContentOverflowing] = useState(false);
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const update = () => setContentOverflowing(el.scrollHeight > el.clientHeight + 1);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const mo = new MutationObserver(update);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [activeTab]);

  useEffect(() => {
    if (!inferenceDropdownOpen) return;
    const handler = (e: MouseEvent) => {
      if (inferenceRef.current && !inferenceRef.current.contains(e.target as Node)) {
        setInferenceDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [inferenceDropdownOpen]);

  const handleInferenceSelect = useCallback((id: SettingsTab) => {
    selectTab(id);
    setInferenceDropdownOpen(false);
  }, [selectTab]);

  const handleTriggersLoaded = useCallback((triggers: string[]) => {
    setActiveTriggers(triggers);
  }, []);

  return (
    <>
      <Drawer
      opened={settingsOpen}
      onClose={toggleSettings}
      withCloseButton={false}
      position="right"
      size={520}
      lockScroll={false}
      styles={{
        header: { display: "none" },
        overlay: modelDetailOpen
          ? { background: "transparent", pointerEvents: "none" }
          : undefined,
        body: {
          overflow: "hidden",
          display: "flex",
          flexDirection: "column" as const,
          flex: 1,
          minHeight: 0,
          padding: 0,
          position: "relative",
        },
      }}
    >
      {/* ── Tab bar ──────────────────────────────────────── */}
      <div className={classes.tabBar}>
        <div className={classes.tabDropdownWrap} ref={inferenceRef}>
          <button
            type="button"
            className={classes.tab}
            data-active={isInferenceTab || undefined}
            onClick={() => {
              if (isInferenceTab) {
                setInferenceDropdownOpen((o) => !o);
              } else {
                selectTab(activeInferenceTab.id);
              }
            }}
          >
            <span className={classes.tabIcon}>{activeInferenceTab.icon}</span>
            Providers
            <IconChevronDown size={10} className={classes.tabChevron} data-open={inferenceDropdownOpen || undefined} />
          </button>
          {inferenceDropdownOpen && (
            <div className={classes.tabDropdown}>
              {INFERENCE_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={classes.tabDropdownItem}
                  data-active={activeTab === t.id || undefined}
                  onClick={() => handleInferenceSelect(t.id)}
                >
                  <span className={classes.tabIcon}>{t.icon}</span>
                  {t.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {OTHER_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={classes.tab}
            data-active={activeTab === tab.id || undefined}
            onClick={() => {
              selectTab(tab.id);
              setInferenceDropdownOpen(false);
            }}
          >
            <span className={classes.tabIcon}>{tab.icon}</span>
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── Tab content ──────────────────────────────────── */}
      <div
        className={`${classes.content} bonobo-scrollbar-thin`}
        ref={contentRef}
        style={{ position: "relative" }}
        data-overflowing={contentOverflowing || undefined}
      >
        {activeTab === "local" && <ModelPanel mode="local" />}
        {activeTab === "remote" && <ModelPanel mode="remote" />}

        {activeTab === "toolbox" && (
          <>
            <div className={classes.tabHeaderStack}>
              {profileError && (
                <Alert color="red" variant="light" withCloseButton onClose={() => setProfileError(null)}>
                  {profileError}
                </Alert>
              )}
              <ToolBudgetBar onTriggersLoaded={handleTriggersLoaded} />
            </div>

            <SettingSection icon={<IconVideo size={12} />} title="Video Model">
              <VideoModelSelector />
            </SettingSection>

            <BuiltinToolsSection activeTriggers={activeTriggers} refreshKey={builtinToolsRefreshKey} />


            <SettingSection
              icon={<IconCloud size={12} />}
              title="External Sources"
              action={
                <SettingSectionAddBtn onClick={() => setSourceModalOpen(true)} title="Add tool source">
                  <IconPlus size={12} />
                </SettingSectionAddBtn>
              }
            >
              <ExternalSourceSettings
                addModalOpen={sourceModalOpen}
                onCloseAddModal={() => setSourceModalOpen(false)}
              />
            </SettingSection>

            <SettingSection
              icon={<IconServer size={12} />}
              title="Infrastructure"
              collapsible
              defaultOpen={false}
              action={
                <SettingSectionAddBtn onClick={() => setInfraModalOpen(true)} title="Add server">
                  <IconPlus size={12} />
                </SettingSectionAddBtn>
              }
            >
              <InfrastructureSettings
                addModalOpen={infraModalOpen}
                onCloseAddModal={() => setInfraModalOpen(false)}
              />
            </SettingSection>
          </>
        )}

        {activeTab === "agents" && <AgentsPanel />}

        {activeTab === "kb" && <KbPanel />}

        {activeTab === "general" && <GeneralSettingsTab />}
      </div>

      {/* ── Profiles footer (always visible) ──────────────── */}
      <ProfilesFooter
        activeProfileId={activeProfileId}
        profiles={profiles.map((p) => ({ id: p.id, name: p.name }))}
        onLoadProfile={handleLoadProfile}
        onOpenModal={() => setProfilesModalOpened(true)}
        hasChanges={profileHasChanges}
      />

      {/* ── Profiles modal ─────────────────────────────────── */}
      <ProfilesModal
        opened={profilesModalOpened}
        onClose={() => setProfilesModalOpened(false)}
        profiles={profiles}
        activeProfileId={activeProfileId}
        defaultProfileId={defaultProfileId}
        onRestore={stubOnRestore}
        onRename={stubOnRename}
        onDuplicate={stubOnDuplicate}
        onDelete={stubOnDelete}
        onSetDefault={stubOnSetDefault}
        onCreate={stubOnCreate}
      />
    </Drawer>
    </>
  );
}
