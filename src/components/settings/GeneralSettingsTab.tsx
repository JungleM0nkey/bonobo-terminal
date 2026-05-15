import { useState } from "react";
import { Button, NumberInput, Select, SquareToggle, useColorScheme } from "@bonobo/ui";
import {
  IconLayoutSidebar,
  IconMessage,
  IconPalette,
  IconTerminal2,
  IconUserCircle,
} from "@tabler/icons-react";
import { UserAvatar, findUserAvatar } from "../shared/userAvatars/userAvatars.js";
import { TERMINAL_THEMES, findTerminalTheme } from "../terminal/terminalThemes.js";
import { TerminalThemeSwatch } from "../terminal/TerminalThemeSwatch.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { SettingRow } from "./SettingSection.js";
import { ConfigSection, configSectionClasses } from "./shared/ConfigSection.js";
import { RIGHT_TABS } from "../shared/TabBar/index.js";

export function GeneralSettingsTab() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";

  const codeWordWrap = useSettingsStore((s) => s.codeWordWrap);
  const setCodeWordWrap = useSettingsStore((s) => s.setCodeWordWrap);
  const defaultPlanMode = useSettingsStore((s) => s.defaultPlanMode);
  const setDefaultPlanMode = useSettingsStore((s) => s.setDefaultPlanMode);
  const defaultMaxRounds = useSettingsStore((s) => s.defaultMaxRounds);
  const setDefaultMaxRounds = useSettingsStore((s) => s.setDefaultMaxRounds);
  const notifyOnResponse = useSettingsStore((s) => s.notifyOnResponse);
  const setNotifyOnResponse = useSettingsStore((s) => s.setNotifyOnResponse);
  // Store flag is "dismissed"; UI reads as "show". Inverted at this single named site.
  const showLiveWriteWarning = useSettingsStore((s) => !s.dismissLiveWritePreemptWarning);
  const setDismissLiveWriteWarning = useSettingsStore(
    (s) => s.setDismissLiveWritePreemptWarning,
  );
  const terminalTheme = useSettingsStore((s) => s.terminalTheme);
  const setTerminalTheme = useSettingsStore((s) => s.setTerminalTheme);
  const terminalFontSize = useSettingsStore((s) => s.terminalFontSize);
  const setTerminalFontSize = useSettingsStore((s) => s.setTerminalFontSize);
  const hiddenTabs = useSettingsStore((s) => s.hiddenTabs);
  const setTabHidden = useSettingsStore((s) => s.setTabHidden);
  const username = useSettingsStore((s) => s.username);
  const userAvatarId = useSettingsStore((s) => s.userAvatarId);
  const openUserAvatarPicker = useUIStore((s) => s.openUserAvatarPicker);

  const toggleableTabs = RIGHT_TABS.filter((t) => !t.ephemeral && !t.alwaysVisible);
  const visibleTabCount = toggleableTabs.filter((t) => !hiddenTabs.includes(t.id)).length;

  // Per-section collapse state. Profile/Appearance/Chat/Terminal start open
  // (matching the previous SettingSection defaults); Tab visibility starts
  // collapsed since it carries 8+ toggles and is rarely visited.
  const [profileCollapsed, setProfileCollapsed] = useState(false);
  const [appearanceCollapsed, setAppearanceCollapsed] = useState(false);
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const [terminalCollapsed, setTerminalCollapsed] = useState(false);
  const [tabsCollapsed, setTabsCollapsed] = useState(true);

  return (
    <>
      <ConfigSection
        icon={<IconUserCircle size={12} />}
        title="Profile"
        status="connected"
        collapsed={profileCollapsed}
        onToggleCollapse={() => setProfileCollapsed((v) => !v)}
      >
        <div className={configSectionClasses.serviceList}>
          <div className={configSectionClasses.treeRow}>
            <SettingRow label="Display name & avatar">
              <Button
                variant="subtle"
                size="xs"
                onClick={openUserAvatarPicker}
                leftSection={<UserAvatar avatarId={userAvatarId} size={18} />}
              >
                {username || "You"} · {findUserAvatar(userAvatarId).label}
              </Button>
            </SettingRow>
          </div>
        </div>
      </ConfigSection>

      <ConfigSection
        icon={<IconPalette size={12} />}
        title="Appearance"
        status="connected"
        collapsed={appearanceCollapsed}
        onToggleCollapse={() => setAppearanceCollapsed((v) => !v)}
      >
        <div className={configSectionClasses.serviceList}>
          <div className={configSectionClasses.treeRow}>
            <SettingRow label="Dark mode">
              <SquareToggle
                checked={isDark}
                onChange={() => setColorScheme(isDark ? "light" : "dark")}
                size="sm"
              />
            </SettingRow>
          </div>
          <div className={configSectionClasses.treeRow}>
            <SettingRow label="Wrap code in messages">
              <SquareToggle
                checked={codeWordWrap}
                onChange={(e) => setCodeWordWrap(e.currentTarget.checked)}
                size="sm"
              />
            </SettingRow>
          </div>
        </div>
      </ConfigSection>

      <ConfigSection
        icon={<IconMessage size={12} />}
        title="Chat"
        status="connected"
        collapsed={chatCollapsed}
        onToggleCollapse={() => setChatCollapsed((v) => !v)}
      >
        <div className={configSectionClasses.serviceList}>
          <div className={configSectionClasses.treeRow}>
            <SettingRow label="Default plan mode for new chats">
              <SquareToggle
                checked={defaultPlanMode}
                onChange={(e) => setDefaultPlanMode(e.currentTarget.checked)}
                size="sm"
              />
            </SettingRow>
          </div>
          <div className={configSectionClasses.treeRow}>
            <SettingRow label="Default tool-round budget">
              <NumberInput
                size="xs"
                w={100}
                radius={0}
                min={1}
                max={30}
                step={1}
                value={defaultMaxRounds}
                onChange={(v) => {
                  const n = typeof v === "number" ? v : parseInt(String(v), 10);
                  if (Number.isFinite(n)) setDefaultMaxRounds(n);
                }}
              />
            </SettingRow>
          </div>
          <div className={configSectionClasses.treeRow}>
            <SettingRow label="Notify on response (when unfocused)">
              <SquareToggle
                checked={notifyOnResponse}
                onChange={(e) => setNotifyOnResponse(e.currentTarget.checked)}
                size="sm"
              />
            </SettingRow>
          </div>
          <div className={configSectionClasses.treeRow}>
            <SettingRow label="Show live-write preempt warning">
              <SquareToggle
                checked={showLiveWriteWarning}
                onChange={(e) => setDismissLiveWriteWarning(!e.currentTarget.checked)}
                size="sm"
              />
            </SettingRow>
          </div>
        </div>
      </ConfigSection>

      <ConfigSection
        icon={<IconTerminal2 size={12} />}
        title="Terminal"
        status="connected"
        collapsed={terminalCollapsed}
        onToggleCollapse={() => setTerminalCollapsed((v) => !v)}
      >
        <div className={configSectionClasses.serviceList}>
          <div className={configSectionClasses.treeRow}>
            <SettingRow label="Theme">
              <Select
                size="xs"
                w={220}
                radius={0}
                data={TERMINAL_THEMES.map((t) => ({ value: t.id, label: t.label }))}
                value={terminalTheme}
                onChange={(v) => v && setTerminalTheme(v)}
                allowDeselect={false}
                renderOption={({ option }) => (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", gap: 8 }}>
                    <span>{option.label}</span>
                    <TerminalThemeSwatch theme={findTerminalTheme(option.value).theme} size={9} />
                  </div>
                )}
                rightSection={<TerminalThemeSwatch theme={findTerminalTheme(terminalTheme).theme} size={7} />}
                styles={{ input: { fontFamily: "var(--font-mono)", fontSize: 11 } }}
              />
            </SettingRow>
          </div>
          <div className={configSectionClasses.treeRow}>
            <SettingRow label="Font size">
              <Select
                size="xs"
                w={80}
                radius={0}
                data={["10", "11", "12", "13", "14", "15", "16", "18", "20"]}
                value={String(terminalFontSize)}
                onChange={(v) => v && setTerminalFontSize(Number(v))}
                allowDeselect={false}
                styles={{ input: { fontFamily: "var(--font-mono)", fontSize: 11 } }}
              />
            </SettingRow>
          </div>
        </div>
      </ConfigSection>

      <ConfigSection
        icon={<IconLayoutSidebar size={12} />}
        title="Tab visibility"
        subtitle={`${visibleTabCount}/${toggleableTabs.length} visible`}
        status="connected"
        collapsed={tabsCollapsed}
        onToggleCollapse={() => setTabsCollapsed((v) => !v)}
      >
        <div className={configSectionClasses.serviceList}>
          {toggleableTabs.map((tab) => {
            const visible = !hiddenTabs.includes(tab.id);
            return (
              <div key={tab.id} className={configSectionClasses.treeRow}>
                <SettingRow
                  label={<span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{tab.icon}{tab.label}</span>}
                >
                  <SquareToggle
                    checked={visible}
                    onChange={(e) => setTabHidden(tab.id, !e.currentTarget.checked)}
                    size="sm"
                  />
                </SettingRow>
              </div>
            );
          })}
        </div>
      </ConfigSection>
    </>
  );
}
