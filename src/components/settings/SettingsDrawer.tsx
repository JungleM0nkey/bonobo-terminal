import { useEffect, useState, useRef, useCallback } from "react";
import { Drawer, PasswordInput, Switch, useMantineColorScheme, useComputedColorScheme } from "@mantine/core";
import {
  IconCpu,
  IconKey,
  IconPlug,
  IconServer,
  IconCode,
  IconSun,
  IconMoon,
  IconPlugConnected,
  IconSettings,
  IconPlus,
  IconChevronDown,
  IconCloud,
} from "@tabler/icons-react";
import { ModelPanel } from "./ModelPanel";
import { McpServerSettings } from "./McpServerSettings";
import { EnvironmentSettings } from "./EnvironmentSettings";
import { CliToolSettings } from "./CliToolSettings";
import { useAppStore } from "../../stores/appStore";
import classes from "./SettingsDrawer.module.css";

type SettingsTab = "local" | "remote" | "connections" | "general";

type TabDef = { id: SettingsTab; label: string; icon: React.ReactNode };

const INFERENCE_TABS: TabDef[] = [
  { id: "local", label: "Local", icon: <IconCpu size={13} /> },
  { id: "remote", label: "Remote", icon: <IconCloud size={13} /> },
];

const OTHER_TABS: TabDef[] = [
  { id: "connections", label: "Connections", icon: <IconPlugConnected size={14} /> },
  { id: "general", label: "General", icon: <IconSettings size={14} /> },
];

export function SettingsDrawer() {
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const toggleSettings = useAppStore((s) => s.toggleSettings);
  const authToken = useAppStore((s) => s.authToken);
  const setAuthToken = useAppStore((s) => s.setAuthToken);
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme("dark", { getInitialValueInEffect: true });
  const isDark = computedColorScheme === "dark";
  const [activeTab, setActiveTab] = useState<SettingsTab>("local");
  const [inferenceDropdownOpen, setInferenceDropdownOpen] = useState(false);
  const inferenceRef = useRef<HTMLDivElement>(null);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [cliModalOpen, setCliModalOpen] = useState(false);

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

  // Open settings drawer when auth is required (401 from any API call)
  useEffect(() => {
    const handler = () => {
      if (!useAppStore.getState().settingsOpen) {
        toggleSettings();
      }
    };
    window.addEventListener("ta:auth-required", handler);
    return () => window.removeEventListener("ta:auth-required", handler);
  }, [toggleSettings]);

  return (
    <Drawer
      opened={settingsOpen}
      onClose={toggleSettings}
      withCloseButton={false}
      position="right"
      size={520}
      styles={{
        header: { display: "none" },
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

        {activeTab === "connections" && (
          <>
            <div className={classes.sectionRow}>
              <div className={classes.sectionLabel}>
                <span className={classes.sectionLabelIcon}><IconPlug size={13} /></span>
                MCP Servers
              </div>
              <button
                type="button"
                className={classes.addIconBtn}
                onClick={() => setMcpModalOpen(true)}
                title="Add MCP server"
              >
                <IconPlus size={12} />
              </button>
            </div>
            <McpServerSettings
              addModalOpen={mcpModalOpen}
              onCloseAddModal={() => setMcpModalOpen(false)}
            />

            <div className={classes.sectionDivider} />

            <div className={classes.sectionRow}>
              <div className={classes.sectionLabel}>
                <span className={classes.sectionLabelIcon}><IconServer size={13} /></span>
                Environment
              </div>
              <button
                type="button"
                className={classes.addIconBtn}
                onClick={() => setEnvModalOpen(true)}
                title="Add server"
              >
                <IconPlus size={12} />
              </button>
            </div>
            <EnvironmentSettings
              addModalOpen={envModalOpen}
              onCloseAddModal={() => setEnvModalOpen(false)}
            />

            <div className={classes.sectionDivider} />

            <div className={classes.sectionRow}>
              <div className={classes.sectionLabel}>
                <span className={classes.sectionLabelIcon}><IconCode size={13} /></span>
                CLI Tools
              </div>
              <button
                type="button"
                className={classes.addIconBtn}
                onClick={() => setCliModalOpen(true)}
                title="Add CLI source"
              >
                <IconPlus size={12} />
              </button>
            </div>
            <CliToolSettings
              addModalOpen={cliModalOpen}
              onCloseAddModal={() => setCliModalOpen(false)}
            />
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
              <span className={classes.sectionLabelIcon}><IconKey size={13} /></span>
              Authentication
            </div>
            <PasswordInput
              description="Bearer token from server console or .auth-token file"
              value={authToken}
              onChange={(e) => setAuthToken(e.currentTarget.value)}
              placeholder="Paste token here"
              size="sm"
              styles={{
                input: {
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: "12px",
                },
              }}
            />
          </>
        )}
      </div>
    </Drawer>
  );
}
