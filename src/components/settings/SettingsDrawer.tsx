import { useEffect, useState, useRef, useCallback } from "react";
import { Drawer } from "@mantine/core";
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
import { ModelPanel } from "./ModelPanel";
import { ExternalSourceSettings } from "./ExternalSourceSettings";
import { InfrastructureSettings } from "./InfrastructureSettings";
import { BuiltinToolsSection } from "./BuiltinToolsSection";
import { ToolBudgetBar } from "./ToolBudgetBar";
import { VideoModelSelector } from "./VideoModelSelector";
import { AgentsPanel } from "./AgentsPanel";
import { GeneralSettingsTab } from "./GeneralSettingsTab";
import { KbPanel } from "./KbPanel";
import { SettingSection, SettingSectionAddBtn } from "./SettingSection";
import { useUIStore } from "../../stores/uiStore.js";
import { onAuthRequired } from "../../utils/events.js";
import classes from "./SettingsDrawer.module.css";

type SettingsTab = "local" | "remote" | "toolbox" | "agents" | "kb" | "general";

type TabDef = { id: SettingsTab; label: string; icon: React.ReactNode };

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
  const [activeTab, setActiveTab] = useState<SettingsTab>("local");
  const settingsRequestedTab = useUIStore((s) => s.settingsRequestedTab);

  // Apply requested tab when settings opens with a specific tab target
  useEffect(() => {
    if (settingsOpen && settingsRequestedTab) {
      const valid: SettingsTab[] = ["local", "remote", "toolbox", "agents", "kb", "general"];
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
      <div className={`${classes.content} bonobo-scrollbar-thin`}>
        {activeTab === "local" && <ModelPanel mode="local" />}
        {activeTab === "remote" && <ModelPanel mode="remote" />}

        {activeTab === "toolbox" && (
          <>
            <ToolBudgetBar onTriggersLoaded={handleTriggersLoaded} />

            <SettingSection icon={<IconVideo size={12} />} title="Video Model">
              <VideoModelSelector />
            </SettingSection>

            <SettingSection icon={<IconTools size={12} />} title="Built-in Tools">
              <BuiltinToolsSection activeTriggers={activeTriggers} />
            </SettingSection>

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
    </Drawer>
  );
}
