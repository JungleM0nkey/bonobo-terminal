import { useEffect, useState, useRef, useCallback } from "react";
import { Drawer, PasswordInput, Switch, useMantineColorScheme, useComputedColorScheme } from "@mantine/core";
import {
  IconCpu,
  IconKey,
  IconServer,
  IconSun,
  IconMoon,
  IconSettings,
  IconCode,
  IconPlus,
  IconChevronDown,
  IconChevronRight,
  IconCloud,
  IconTools,
  IconVideo,
  IconApi,
} from "@tabler/icons-react";
import { ModelPanel } from "./ModelPanel";
import { ExternalSourceSettings } from "./ExternalSourceSettings";
import { InfrastructureSettings } from "./InfrastructureSettings";
import { BuiltinToolsSection } from "./BuiltinToolsSection";
import { ToolBudgetBar } from "./ToolBudgetBar";
import { VideoModelSelector } from "./VideoModelSelector";
import { ApiKeysSection } from "./ApiKeysSection";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { onAuthRequired } from "../../utils/events.js";
import classes from "./SettingsDrawer.module.css";

type SettingsTab = "local" | "remote" | "toolbox" | "general";

type TabDef = { id: SettingsTab; label: string; icon: React.ReactNode };

const INFERENCE_TABS: TabDef[] = [
  { id: "local", label: "Local", icon: <IconCpu size={13} /> },
  { id: "remote", label: "Remote", icon: <IconCloud size={13} /> },
];

const OTHER_TABS: TabDef[] = [
  { id: "toolbox", label: "Toolbox", icon: <IconTools size={14} /> },
  { id: "general", label: "General", icon: <IconSettings size={14} /> },
];

export function SettingsDrawer() {
  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const toggleSettings = useUIStore((s) => s.toggleSettings);
  const authToken = useSettingsStore((s) => s.authToken);
  const setAuthToken = useSettingsStore((s) => s.setAuthToken);
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme("dark", { getInitialValueInEffect: true });
  const isDark = computedColorScheme === "dark";
  const [activeTab, setActiveTab] = useState<SettingsTab>("local");
  const settingsRequestedTab = useUIStore((s) => s.settingsRequestedTab);

  // Apply requested tab when settings opens with a specific tab target
  useEffect(() => {
    if (settingsOpen && settingsRequestedTab) {
      const valid: SettingsTab[] = ["local", "remote", "toolbox", "general"];
      if (valid.includes(settingsRequestedTab as SettingsTab)) {
        setActiveTab(settingsRequestedTab as SettingsTab);
      }
      useUIStore.setState({ settingsRequestedTab: null });
    }
  }, [settingsOpen, settingsRequestedTab]);

  const [inferenceDropdownOpen, setInferenceDropdownOpen] = useState(false);
  const inferenceRef = useRef<HTMLDivElement>(null);
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [infraModalOpen, setInfraModalOpen] = useState(false);
  const [infraCollapsed, setInfraCollapsed] = useState(true);
  const [activeTriggers, setActiveTriggers] = useState<string[]>([]);

  const isInferenceTab = activeTab === "local" || activeTab === "remote";
  const activeInferenceTab = INFERENCE_TABS.find((t) => t.id === activeTab) ?? INFERENCE_TABS[0];

  // Close dropdown on outside click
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
    setActiveTab(id);
    setInferenceDropdownOpen(false);
  }, []);

  const handleTriggersLoaded = useCallback((triggers: string[]) => {
    setActiveTriggers(triggers);
  }, []);

  // Open settings drawer on General tab when auth is required (401 from any API call)
  useEffect(() => {
    return onAuthRequired(() => {
      useUIStore.setState({ settingsRequestedTab: "general" });
      if (!useUIStore.getState().settingsOpen) {
        toggleSettings();
      }
    });
  }, [toggleSettings]);

  return (
    <Drawer
      opened={settingsOpen}
      onClose={toggleSettings}
      withCloseButton={false}
      position="right"
      size={520}
      lockScroll={false}
      styles={{
        header: { display: "none" },
        content: { overflow: "hidden", display: "flex", flexDirection: "column" as const },
        body: {
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minHeight: 0,
          overflow: "hidden",
          padding: 0,
        },
      }}
    >
      {/* ── Tab bar ──────────────────────────────────────── */}
      <div className={classes.tabBar}>
        {/* Inference dropdown tab */}
        <div className={classes.tabDropdownWrap} ref={inferenceRef}>
          <button
            type="button"
            className={classes.tab}
            data-active={isInferenceTab || undefined}
            onClick={() => {
              if (isInferenceTab) {
                setInferenceDropdownOpen((o) => !o);
              } else {
                setActiveTab(activeInferenceTab.id);
              }
            }}
          >
            <span className={classes.tabIcon}>{activeInferenceTab.icon}</span>
            {activeInferenceTab.label}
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
            onClick={() => { setActiveTab(tab.id); setInferenceDropdownOpen(false); }}
          >
            <span className={classes.tabIcon}>{tab.icon}</span>
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── Tab content ──────────────────────────────────── */}
      <div className={classes.content}>
        {activeTab === "local" && <ModelPanel mode="local" />}
        {activeTab === "remote" && <ModelPanel mode="remote" />}

        {activeTab === "toolbox" && (
          <>
            {/* Tool Budget Bar */}
            <ToolBudgetBar onTriggersLoaded={handleTriggersLoaded} />

            <div className={classes.sectionDivider} />

            {/* Video Model */}
            <div className={classes.sectionRow}>
              <div className={classes.sectionLabel}>
                <span className={classes.sectionLabelIcon}><IconVideo size={13} /></span>
                Video Model
              </div>
            </div>
            <VideoModelSelector />

            <div className={classes.sectionDivider} />

            {/* Built-in Tools */}
            <div className={classes.sectionRow}>
              <div className={classes.sectionLabel}>
                <span className={classes.sectionLabelIcon}><IconTools size={13} /></span>
                Built-in Tools
              </div>
            </div>
            <BuiltinToolsSection activeTriggers={activeTriggers} />

            <div className={classes.sectionDivider} />

            {/* External Sources (merged MCP + CLI) */}
            <div className={classes.sectionRow}>
              <div className={classes.sectionLabel}>
                <span className={classes.sectionLabelIcon}><IconCloud size={13} /></span>
                External Sources
              </div>
              <button
                type="button"
                className={classes.addIconBtn}
                onClick={() => setSourceModalOpen(true)}
                title="Add tool source"
              >
                <IconPlus size={12} />
              </button>
            </div>
            <ExternalSourceSettings
              addModalOpen={sourceModalOpen}
              onCloseAddModal={() => setSourceModalOpen(false)}
            />

            <div className={classes.sectionDivider} />

            {/* Infrastructure (SSH) — collapsed by default */}
            <div className={classes.sectionRow}>
              <div
                className={classes.sectionLabel}
                style={{ cursor: "pointer" }}
                onClick={() => setInfraCollapsed((c) => !c)}
              >
                <span className={classes.sectionLabelIcon}>
                  <IconChevronRight
                    size={10}
                    style={{
                      transition: "transform 80ms ease",
                      transform: infraCollapsed ? "none" : "rotate(90deg)",
                    }}
                  />
                </span>
                <span className={classes.sectionLabelIcon}><IconServer size={13} /></span>
                Infrastructure
              </div>
              {!infraCollapsed && (
                <button
                  type="button"
                  className={classes.addIconBtn}
                  onClick={() => setInfraModalOpen(true)}
                  title="Add server"
                >
                  <IconPlus size={12} />
                </button>
              )}
            </div>
            {!infraCollapsed && (
              <InfrastructureSettings
                addModalOpen={infraModalOpen}
                onCloseAddModal={() => setInfraModalOpen(false)}
              />
            )}
          </>
        )}

        {activeTab === "general" && (
          <>
            <div className={classes.sectionLabel}>
              <span className={classes.sectionLabelIcon}>
                {isDark ? <IconMoon size={13} /> : <IconSun size={13} />}
              </span>
              Appearance
            </div>
            <div className={classes.settingRow}>
              <span className={classes.settingLabel}>Dark mode</span>
              <Switch
                checked={isDark}
                onChange={() => setColorScheme(isDark ? "light" : "dark")}
                size="sm"
              />
            </div>

            <div className={classes.sectionDivider} />

            <div className={classes.sectionLabel}>
              <span className={classes.sectionLabelIcon}><IconCode size={13} /></span>
              Code Blocks
            </div>
            <div className={classes.settingRow}>
              <span className={classes.settingLabel}>Word wrap</span>
              <Switch
                checked={useUIStore((s) => s.codeWordWrap)}
                onChange={(e) => useUIStore.getState().setCodeWordWrap(e.currentTarget.checked)}
                size="sm"
              />
            </div>

            <div className={classes.sectionDivider} />

            <div className={classes.sectionLabel}>
              <span className={classes.sectionLabelIcon}><IconKey size={13} /></span>
              Authentication
            </div>
            <PasswordInput
              value={authToken}
              onChange={(e) => setAuthToken(e.currentTarget.value)}
              placeholder="Bearer token"
              description="From server console or .auth-token file"
              size="xs"
              styles={{
                input: {
                  fontFamily: "var(--font-mono)",
                  fontSize: "10px",
                  borderRadius: 0,
                },
              }}
            />

            <div className={classes.sectionDivider} />

            <div className={classes.sectionLabel}>
              <span className={classes.sectionLabelIcon}><IconApi size={13} /></span>
              API Keys
            </div>
            <ApiKeysSection />
          </>
        )}
      </div>
    </Drawer>
  );
}
