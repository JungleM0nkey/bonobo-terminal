import { useEffect, useState, useRef, useCallback } from "react";
import { Alert, Drawer, Tabs } from "@bonobo/ui";
import {
  IconSettings,
  IconTools,
  IconBrain,
  IconCloud,
  IconDatabase,
  IconList,
  IconNetwork,
  IconBolt,
  IconActivity,
  IconServer,
  IconStack2,
  IconHeart,
} from "@tabler/icons-react";
import { ProvidersPanel } from "./models/ProvidersPanel.js";
import { OverflowPillAffordance } from "../shared/OverflowPillAffordance";
import { ExternalSourceSettings } from "./knowledge/ExternalSourceSettings";
import { InfrastructureSettings } from "./infrastructure/InfrastructureSettings";
import { BuiltinToolsSection } from "./tools/BuiltinToolsSection";
import { ToolsTabFilter, type ToolsFilterScope } from "./tools/ToolsTabFilter";
import { AgentsPanel } from "./agents/AgentsPanel";
import { HostsPanel } from "./hosts/HostsPanel";
import { CapabilitiesPanel } from "./capabilities/CapabilitiesPanel";
import { GeneralSettingsTab } from "./GeneralSettingsTab";
import { AboutPanel } from "./about/AboutPanel";
import { KbPanel } from "./knowledge/KbPanel";
import { DiagnosticsPanel } from "./diagnostics/DiagnosticsPanel";
import { DiagnosticsShell } from "./diagnostics/DiagnosticsShell";
import { ProfilesFooter } from "./profiles/ProfilesFooter.js";
import { ProfilesModal } from "./profiles/ProfilesModal.js";
import { useUIStore, isSettingsTab, type SettingsTab } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useModelsStore } from "../../stores/modelsStore.js";
import { apiFetch } from "../../services/api.js";
import { useProfileSnapshot } from "../../hooks/projects/useProfileSnapshot.js";
import classes from "./SettingsDrawer.module.css";

/** Flat rail item — single navigation row, optionally deprecated.
 *  Providers + Toolbox group their sub-tabs inside the panel via
 *  `<Tabs variant="subtle">` (matching the Network tab), so the rail is
 *  purely flat with no group/child hierarchy. */
type RailItem = {
  id: string;
  label: string;
  icon: React.ReactNode;
  tab: SettingsTab;
  /** Soft-deprecation marker — shows a "(legacy)" suffix and dims the row.
   *  Used while a tab is kept for one release before removal. */
  deprecated?: boolean;
};

const RAIL: RailItem[] = [
  { id: "providers", label: "Providers", icon: <IconBolt size={13} />, tab: "local" },
  { id: "toolbox", label: "Toolbox", icon: <IconTools size={13} />, tab: "toolbox" },
  { id: "network", label: "Network", icon: <IconNetwork size={13} />, tab: "network" },
  { id: "hosts", label: "Hosts", icon: <IconServer size={13} />, tab: "hosts" },
  { id: "capabilities", label: "Capabilities", icon: <IconStack2 size={13} />, tab: "capabilities" },
  { id: "agents", label: "Agents", icon: <IconBrain size={13} />, tab: "agents", deprecated: true },
  { id: "kb", label: "KB", icon: <IconDatabase size={13} />, tab: "kb" },
  { id: "diagnostics", label: "Diagnostics", icon: <IconActivity size={13} />, tab: "diagnostics" },
  { id: "general", label: "General", icon: <IconSettings size={13} />, tab: "general" },
  { id: "about", label: "About", icon: <IconHeart size={13} />, tab: "about" },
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

  // Resolve the virtual "providers" rail/request key to a concrete inference
  // tab: prefer the currently-active preset's mode, fall back to whatever
  // local/remote was persisted last.
  const resolveProvidersTab = useCallback((): SettingsTab => {
    const ui = useUIStore.getState();
    const activeModelId = useSettingsStore.getState().model;
    if (activeModelId) return ui.presetIsRemote ? "remote" : "local";
    return ui.lastSettingsTab === "remote" ? "remote" : "local";
  }, []);

  useEffect(() => {
    if (!settingsOpen || !settingsRequestedTab) return;

    if (settingsRequestedTab === "providers") {
      selectTab(resolveProvidersTab());
    } else if (isSettingsTab(settingsRequestedTab)) {
      selectTab(settingsRequestedTab);
    } else {
      console.warn("[SettingsDrawer] Unknown settingsRequestedTab:", settingsRequestedTab);
    }
    useUIStore.setState({ settingsRequestedTab: null });
  }, [settingsOpen, settingsRequestedTab, selectTab, resolveProvidersTab]);

  const [activeTriggers, setActiveTriggers] = useState<string[]>([]);
  const [builtinToolsRefreshKey, setBuiltinToolsRefreshKey] = useState(0);
  // Mirrors builtinToolsRefreshKey for the External sources panel — bumped
  // when a profile restore writes /api/mcp/tools-state so ExternalSourceSettings
  // refetches its server list (which carries each tool's `enabled` flag).
  const [externalRefreshKey, setExternalRefreshKey] = useState(0);
  // Top-level toolbox filter — owned here so both BuiltinToolsSection and
  // ExternalSourceSettings read the same query/scope. The scope is driven
  // by the inner `<Tabs.List>` sub-tab bar at the top of the Toolbox panel.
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
    mcpToolsDisabled?: string[];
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
    if (result.mcpToolsDisabled) {
      // PUT silently strips entries pointing at unknown servers, so a
      // partial restore is the expected behavior when an MCP server has been
      // removed since the snapshot was taken.
      const res = await apiFetch("/api/mcp/tools-state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disabled: result.mcpToolsDisabled }),
      });
      if (!res.ok) {
        setProfileError(
          (prev) => prev ?? "Profile restore partially failed: MCP tool list could not be saved.",
        );
      } else {
        setExternalRefreshKey((k) => k + 1);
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
  // Providers is a virtual rail item (no `"providers"` SettingsTab value);
  // route through the resolver so the click lands on local/remote based on
  // the active preset.
  const handleRailSelect = useCallback((item: RailItem) => {
    if (item.id === "providers") {
      selectTab(resolveProvidersTab());
      return;
    }
    selectTab(item.tab);
  }, [selectTab, resolveProvidersTab]);

  // ── Active row derivation ────────────────────────────────
  // Providers rail row highlights for either local or remote (its two
  // inner sub-tabs). All other rows are 1:1 with their `tab`.
  const isRailItemActive = useCallback((item: RailItem): boolean => {
    if (item.id === "providers") return activeTab === "local" || activeTab === "remote";
    return item.tab === activeTab;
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
          {RAIL.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={classes.railItem}
              data-active={isRailItemActive(entry) || undefined}
              data-deprecated={entry.deprecated || undefined}
              title={entry.deprecated ? "Legacy — superseded by Hosts + Capabilities" : undefined}
              onClick={() => handleRailSelect(entry)}
            >
              <span className={classes.railIcon}>{entry.icon}</span>
              {entry.label}
              {entry.deprecated && (
                <span style={{ opacity: 0.55, fontSize: "0.85em", marginLeft: 4 }}>
                  (legacy)
                </span>
              )}
            </button>
          ))}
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
          {(activeTab === "local" || activeTab === "remote") && (
            <ProvidersPanel activeTab={activeTab} onChange={selectTab} />
          )}

          {activeTab === "toolbox" && (
            <>
              {profileError && (
                <div className={classes.tabHeaderStack}>
                  <Alert color="red" variant="light" withCloseButton onClose={() => setProfileError(null)}>
                    {profileError}
                  </Alert>
                </div>
              )}

              {/* Sub-tab bar — promoted from the previous in-`ToolsTabFilter`
                  Select dropdown. Mirrors the Network tab's `<Tabs variant="subtle">`
                  chrome. Behaviour identical to the old dropdown: switching
                  scope toggles which of the two sub-panels render below. */}
              <Tabs
                value={toolsFilterScope}
                onChange={(v) => v && setToolsFilterScope(v as ToolsFilterScope)}
                variant="subtle"
              >
                <Tabs.List>
                  <Tabs.Tab value="all" leftSection={<IconList size={12} />}>
                    All
                  </Tabs.Tab>
                  <Tabs.Tab value="builtin" leftSection={<IconTools size={12} />}>
                    Built-in
                  </Tabs.Tab>
                  <Tabs.Tab value="external" leftSection={<IconCloud size={12} />}>
                    External
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs>

              <ToolsTabFilter
                query={toolsFilterQuery}
                onQueryChange={setToolsFilterQuery}
              />

              {/* Both sub-sections render their own ConfigSection cards (10
                  for built-in, 3 for external) and stack flush via the
                  shared tree pattern. Per-scope hidden flags suppress the
                  inactive half (no Tabs.Panel — the scope flag here is the
                  source of truth, and using panels would require duplicating
                  the JSX for the "all" case). */}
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
                    />

                    {showExternal && (
                      <ExternalSourceSettings
                        filterQuery={toolsFilterQuery}
                        refreshKey={externalRefreshKey}
                      />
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
              <DiagnosticsPanel />
            </DiagnosticsShell>
          )}

          {activeTab === "general" && <GeneralSettingsTab />}

          {activeTab === "about" && <AboutPanel />}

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
