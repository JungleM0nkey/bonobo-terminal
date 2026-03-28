import { useEffect, useState } from "react";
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
} from "@tabler/icons-react";
import { ModelPanel } from "./ModelPanel";
import { McpServerSettings } from "./McpServerSettings";
import { EnvironmentSettings } from "./EnvironmentSettings";
import { CliToolSettings } from "./CliToolSettings";
import { useAppStore } from "../../stores/appStore";
import classes from "./SettingsDrawer.module.css";

type SettingsTab = "inference" | "connections" | "general";

const TABS: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { id: "inference", label: "Inference", icon: <IconCpu size={14} /> },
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
  const [activeTab, setActiveTab] = useState<SettingsTab>("inference");
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [cliModalOpen, setCliModalOpen] = useState(false);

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
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={classes.tab}
            data-active={activeTab === tab.id || undefined}
            onClick={() => setActiveTab(tab.id)}
          >
            <span className={classes.tabIcon}>{tab.icon}</span>
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── Tab content ──────────────────────────────────── */}
      <div className={classes.content}>
        {activeTab === "inference" && <ModelPanel />}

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
