import { Button, NumberInput, Select, SquareToggle, useColorScheme } from "@bonobo/ui";
import { UserAvatar, findUserAvatar } from "../shared/userAvatars/userAvatars";
import { TERMINAL_THEMES, findTerminalTheme } from "../terminal/terminalThemes";
import { TerminalThemeSwatch } from "../terminal/TerminalThemeSwatch";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { SettingSection, SettingRow } from "./SettingSection";
import { RIGHT_TABS } from "../shared/TabBar";

export function GeneralSettingsTab() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";

  const codeWordWrap = useSettingsStore((s) => s.codeWordWrap);
  const defaultPlanMode = useSettingsStore((s) => s.defaultPlanMode);
  const defaultMaxRounds = useSettingsStore((s) => s.defaultMaxRounds);
  const notifyOnResponse = useSettingsStore((s) => s.notifyOnResponse);
  const terminalTheme = useSettingsStore((s) => s.terminalTheme);
  const terminalFontSize = useSettingsStore((s) => s.terminalFontSize);
  const hiddenTabs = useSettingsStore((s) => s.hiddenTabs);
  const setTabHidden = useSettingsStore((s) => s.setTabHidden);
  const username = useSettingsStore((s) => s.username);
  const userAvatarId = useSettingsStore((s) => s.userAvatarId);
  const openUserAvatarPicker = useUIStore((s) => s.openUserAvatarPicker);

  return (
    <SettingSection>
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

      <SettingRow label="Dark mode">
        <SquareToggle
          checked={isDark}
          onChange={() => setColorScheme(isDark ? "light" : "dark")}
          size="sm"
        />
      </SettingRow>
      <SettingRow label="Code word wrap">
        <SquareToggle
          checked={codeWordWrap}
          onChange={(e) => useSettingsStore.getState().setCodeWordWrap(e.currentTarget.checked)}
          size="sm"
        />
      </SettingRow>
      <SettingRow label="Plan mode for new conversations">
        <SquareToggle
          checked={defaultPlanMode}
          onChange={(e) => useSettingsStore.getState().setDefaultPlanMode(e.currentTarget.checked)}
          size="sm"
        />
      </SettingRow>
      <SettingRow label="Tool rounds per turn (default budget)">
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
            if (Number.isFinite(n)) useSettingsStore.getState().setDefaultMaxRounds(n);
          }}
        />
      </SettingRow>
      <SettingRow label="Notify when response ready (while unfocused)">
        <SquareToggle
          checked={notifyOnResponse}
          onChange={(e) => useSettingsStore.getState().setNotifyOnResponse(e.currentTarget.checked)}
          size="sm"
        />
      </SettingRow>
      <SettingRow label="Terminal theme">
        <Select
          size="xs"
          w={220}
          radius={0}
          data={TERMINAL_THEMES.map((t) => ({ value: t.id, label: t.label }))}
          value={terminalTheme}
          onChange={(v) => v && useSettingsStore.getState().setTerminalTheme(v)}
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
      <SettingRow label="Terminal font size">
        <Select
          size="xs"
          w={80}
          radius={0}
          data={["10", "11", "12", "13", "14", "15", "16", "18", "20"]}
          value={String(terminalFontSize)}
          onChange={(v) => v && useSettingsStore.getState().setTerminalFontSize(Number(v))}
          allowDeselect={false}
          styles={{ input: { fontFamily: "var(--font-mono)", fontSize: 11 } }}
        />
      </SettingRow>

      {RIGHT_TABS.filter((t) => !t.ephemeral && !t.alwaysVisible).map((tab) => {
        const visible = !hiddenTabs.includes(tab.id);
        return (
          <SettingRow
            key={tab.id}
            label={<span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{tab.icon}{tab.label}</span>}
          >
            <SquareToggle
              checked={visible}
              onChange={(e) => setTabHidden(tab.id, !e.currentTarget.checked)}
              size="sm"
            />
          </SettingRow>
        );
      })}
    </SettingSection>
  );
}
