import { useEffect, useState, useRef, useCallback } from "react";
import { Alert, Drawer } from "@bonobo/ui";
import {
  IconSettings,
  IconPlus,
  IconCloud,
  IconTools,
  IconBrain,
  IconDatabase,
  IconNetwork,
  IconBolt,
  IconActivity,
  IconServer,
  IconStack2,
} from "@tabler/icons-react";
import { ModelPanel } from "./models/ModelPanel";
import { OverflowPillAffordance } from "../shared/OverflowPillAffordance";
import { ExternalSourceSettings } from "./knowledge/ExternalSourceSettings";
import { InfrastructureSettings } from "./infrastructure/InfrastructureSettings";
import { BuiltinToolsSection } from "./tools/BuiltinToolsSection";
import { ToolsTabFilter, type ToolsFilterScope } from "./tools/ToolsTabFilter";
import { AgentsPanel } from "./agents/AgentsPanel";
import { HostsPanel } from "./hosts/HostsPanel";
import { CapabilitiesPanel } from "./capabilities/CapabilitiesPanel";
import { GeneralSettingsTab } from "./GeneralSettingsTab";
import { KbPanel } from "./knowledge/KbPanel";
import { LogViewer } from "./diagnostics/LogViewer";
import { DiagnosticsShell } from "./diagnostics/DiagnosticsShell";
import { SettingSection, SettingSectionAddBtn } from "./SettingSection";
import { ProfilesFooter } from "./profiles/ProfilesFooter.js";
import { ProfilesModal } from "./profiles/ProfilesModal.js";
import { useUIStore, isSettingsTab, type SettingsTab } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useModelsStore } from "../../stores/modelsStore.js";
import { apiFetch } from "../../services/api.js";
import { useProfileSnapshot } from "../../hooks/projects/useProfileSnapshot.js";
import classes from "./SettingsDrawer.module.css";

/** A rail entry is either a clickable item, a group parent (also clickable —
 *  navigates to a default child), or a non-interactive section header. */
type RailItem = {
  kind: "item";
  id: string;
  label: string;
  /** Top-level items have an icon; nested children intentionally don't —
   *  their tree connector takes the visual role of the icon. */
  icon?: React.ReactNode;
  tab: SettingsTab;
  /** When set, navigating here also forces the toolbox scope filter. */
  scope?: ToolsFilterScope;
  indent?: boolean;
  /** Soft-deprecation marker — shows a "(legacy)" suffix and dims the row.
   *  Used while a tab is kept for one release before removal. */
  deprecated?: boolean;
};
type RailGroup = {
  kind: "group";
  id: string;
  label: string;
  icon: React.ReactNode;
  /** Tab the parent row maps to when clicked. */
  tab: SettingsTab;
  scope?: ToolsFilterScope;
  children: RailItem[];
};
type RailEntry = RailItem | RailGroup;

const RAIL: RailEntry[] = [
  {
    kind: "group",
    id: "providers",
    label: "Providers",
    icon: <IconBolt size={13} />,
    tab: "local",
    children: [
      { kind: "item", id: "local", label: "Local", tab: "local", indent: true },
      { kind: "item", id: "remote", label: "Remote", tab: "remote", indent: true },
    ],
  },
  {
    kind: "group",
    id: "toolbox",
    label: "Toolbox",
    icon: <IconTools size={13} />,
    tab: "toolbox",
    scope: "all",
    children: [
      { kind: "item", id: "toolbox-builtin", label: "Built-in", tab: "toolbox", scope: "builtin", indent: true },
      { kind: "item", id: "toolbox-external", label: "External", tab: "toolbox", scope: "external", indent: true },
    ],
  },
  { kind: "item", id: "network", label: "Network", icon: <IconNetwork size={13} />, tab: "network" },
  { kind: "item", id: "hosts", label: "Hosts", icon: <IconServer size={13} />, tab: "hosts" },
  { kind: "item", id: "capabilities", label: "Capabilities", icon: <IconStack2 size={13} />, tab: "capabilities" },
  {
    kind: "item",
    id: "agents",
    label: "Agents",
    icon: <IconBrain size={13} />,
    tab: "agents",
    deprecated: true,
  },
  { kind: "item", id: "kb", label: "KB", icon: <IconDatabase size={13} />, tab: "kb" },
  { kind: "item", id: "diagnostics", label: "Diagnostics", icon: <IconActivity size={13} />, tab: "diagnostics" },
  { kind: "item", id: "general", label: "General", icon: <IconSettings size={13} />, tab: "general" },
];

export function SettingsDrawer() {
  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const toggleSettings = useUIStore((s) => s.toggleSettings);
  // When the floating model-detail window is open we want the user to
  // interact with both the Settings drawer and the window simultaneously,
  // so we hide the Drawer's own scrim (z-index ~1000, sits above the FW).
  // Same applies to the capture overlay — it lives in FloatingWindowsHost
  // and would otherwise be visibly dimmed by the drawer scrim sitting on top.
  const modelDetailOpen = useModelsStore((s) => s.detailRepoId !== null);
  const captureOverlayOpen = useUIStore((s) => s.captureOverlayOpen);
  const hideScrim = modelDetailOpen || captureOverlayOpen;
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

  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [activeTriggers, setActiveTriggers] = useState<string[]>([]);
  const [builtinToolsRefreshKey, setBuiltinToolsRefreshKey] = useState(0);
  // Top-level toolbox filter — owned here so both BuiltinToolsSection and
  // ExternalSourceSettings read the same query/scope. Rail rows for
  // Built-in / External force this scope; the inner ToolsTabFilter Select
  // remains the source of truth and stays in sync.
  const [toolsFilterQuery, setToolsFilterQuery] = useState("");
  const [toolsFilterScope, setToolsFilterScope] = useState<ToolsFilterScope>("all");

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

  // ── Rail click handler ───────────────────────────────────
  // Rail rows are tab+scope composites. Built-in/External force the
  // toolbox scope; everything else clears it implicitly (the scope only
  // matters while activeTab === "toolbox").
  const handleRailSelect = useCallback((tab: SettingsTab, scope?: ToolsFilterScope) => {
    selectTab(tab);
    if (tab === "toolbox" && scope !== undefined) {
      setToolsFilterScope(scope);
    }
  }, [selectTab]);

  // ── Active row derivation ────────────────────────────────
  // For toolbox children: active only when the inner scope matches.
  // When scope is "all", neither child highlights — only the parent does.
  const isRailItemActive = useCallback((item: RailItem): boolean => {
    if (item.tab !== activeTab) return false;
    if (activeTab === "toolbox") return item.scope === toolsFilterScope;
    return true;
  }, [activeTab, toolsFilterScope]);

  const isRailGroupActive = useCallback((group: RailGroup): boolean => {
    if (group.id === "providers") return activeTab === "local" || activeTab === "remote";
    if (group.id === "toolbox") return activeTab === "toolbox";
    return false;
  }, [activeTab]);

  const contentRef = useRef<HTMLDivElement>(null);
  const isProvidersMode = activeTab === "local" || activeTab === "remote";
  // Tabs with a card-grid surface where a card count is meaningful.
  // Toolbox/General are heterogeneous (section blocks, form rows) — they
  // hide the scrollbar too, but use `mode="indicator"` so the pill reads
  // a plain "more ⌄" without a misleading count.
  const hidesScrollbar =
    isProvidersMode ||
    activeTab === "toolbox" ||
    activeTab === "network" ||
    activeTab === "general" ||
    activeTab === "diagnostics";
  const affordanceMode: "count" | "indicator" = isProvidersMode
    ? "count"
    : "indicator";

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
      size={620}
      lockScroll={false}
      styles={{
        header: { display: "none" },
        overlay: hideScrim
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
          // One notch darker than `--bonobo-color-body` (the default
          // drawer background) so the slideout reads as a slightly
          // recessed surface against the main app. `.rail` mirrors this
          // in SettingsDrawer.module.css so the rail + content stay
          // visually unified.
          background:
            "light-dark(var(--bonobo-color-dark-0), var(--bonobo-color-dark-8))",
        },
      }}
    >
      <div className={classes.shell}>
        {/* ── Vertical rail ──────────────────────────────── */}
        <nav className={classes.rail} aria-label="Settings sections">
          {RAIL.map((entry) => {
            if (entry.kind === "item") {
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={classes.railItem}
                  data-active={isRailItemActive(entry) || undefined}
                  data-deprecated={entry.deprecated || undefined}
                  title={entry.deprecated ? "Legacy — superseded by Hosts + Capabilities" : undefined}
                  onClick={() => handleRailSelect(entry.tab, entry.scope)}
                >
                  {entry.icon && <span className={classes.railIcon}>{entry.icon}</span>}
                  {entry.label}
                  {entry.deprecated && (
                    <span style={{ opacity: 0.55, fontSize: "0.85em", marginLeft: 4 }}>
                      (legacy)
                    </span>
                  )}
                </button>
              );
            }
            const groupActive = isRailGroupActive(entry);
            const lastIdx = entry.children.length - 1;
            return (
              <div key={entry.id} className={classes.railGroup}>
                <button
                  type="button"
                  className={classes.railParent}
                  data-active={groupActive || undefined}
                  onClick={() => handleRailSelect(entry.tab, entry.scope)}
                >
                  <span className={classes.railIcon}>{entry.icon}</span>
                  {entry.label}
                </button>
                {entry.children.map((child, idx) => (
                  <button
                    key={child.id}
                    type="button"
                    className={classes.railItem}
                    data-active={isRailItemActive(child) || undefined}
                    data-indent
                    data-last={idx === lastIdx || undefined}
                    onClick={() => handleRailSelect(child.tab, child.scope)}
                  >
                    {child.icon && <span className={classes.railIcon}>{child.icon}</span>}
                    {child.label}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>

        {/* ── Tab content ──────────────────────────────────── */}
        <div
          ref={contentRef}
          className={
            hidesScrollbar
              ? classes.content
              : `${classes.content} bonobo-scrollbar-thin`
          }
          style={{ position: "relative" }}
        >
          {activeTab === "local" && <ModelPanel mode="local" />}
          {activeTab === "remote" && <ModelPanel mode="remote" />}

          {activeTab === "toolbox" && (
            <>
              {profileError && (
                <div className={classes.tabHeaderStack}>
                  <Alert color="red" variant="light" withCloseButton onClose={() => setProfileError(null)}>
                    {profileError}
                  </Alert>
                </div>
              )}

              <ToolsTabFilter
                query={toolsFilterQuery}
                scope={toolsFilterScope}
                onQueryChange={setToolsFilterQuery}
                onScopeChange={setToolsFilterScope}
              />

              {/* Sections render based on the filter scope. A section is
                   rendered `tight` when something else is visible directly
                   above it so adjacent sections stack flush. */}
              {(() => {
                const showBuiltin = toolsFilterScope !== "external";
                const showExternal = toolsFilterScope !== "builtin";
                return (
                  <>
                    <BuiltinToolsSection
                      activeTriggers={activeTriggers}
                      refreshKey={builtinToolsRefreshKey}
                      onTriggersLoaded={handleTriggersLoaded}
                      filterQuery={toolsFilterQuery}
                      hidden={!showBuiltin}
                      tight
                    />

                    {showExternal && (
                      <SettingSection
                        icon={<IconCloud size={12} />}
                        title="External Sources"
                        tight
                        action={
                          <SettingSectionAddBtn onClick={() => setSourceModalOpen(true)} title="Add tool source">
                            <IconPlus size={12} />
                          </SettingSectionAddBtn>
                        }
                      >
                        <ExternalSourceSettings
                          addModalOpen={sourceModalOpen}
                          onCloseAddModal={() => setSourceModalOpen(false)}
                          filterQuery={toolsFilterQuery}
                        />
                      </SettingSection>
                    )}
                  </>
                );
              })()}
            </>
          )}

          {activeTab === "network" && <InfrastructureSettings />}

          {activeTab === "hosts" && <HostsPanel />}

          {activeTab === "capabilities" && <CapabilitiesPanel />}

          {activeTab === "agents" && <AgentsPanel />}

          {activeTab === "kb" && <KbPanel />}

          {activeTab === "diagnostics" && (
            <DiagnosticsShell>
              <LogViewer />
            </DiagnosticsShell>
          )}

          {activeTab === "general" && <GeneralSettingsTab />}

          {/* Bottom-of-list affordance — hides the native scrollbar, fades
              the bottom edge, and shows a sticky pill when content sits below
              the fold. Local/Remote use `mode="count"` to display "{N} more"
              (cards are uniformly sized DraggableCardRows with `data-card-id`).
              Toolbox/General use `mode="indicator"` for a plain "more ⌄" since
              their content is heterogeneous. Must be the LAST child of
              `.content` so the pill's `position: sticky` anchor is correct. */}
          {hidesScrollbar && (
            <OverflowPillAffordance
              containerRef={contentRef}
              mode={affordanceMode}
            />
          )}
        </div>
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
