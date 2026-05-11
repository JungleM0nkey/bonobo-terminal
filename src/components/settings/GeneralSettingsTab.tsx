import { useEffect, useState, useCallback } from "react";
import { Button, Loader, PasswordInput, Select, SquareToggle, useColorScheme } from "@bonobo/ui";
import {
  IconKey,
  IconSun,
  IconMoon,
  IconShield,
  IconLayoutSidebar,
  IconUser,
} from "@tabler/icons-react";
import { UserAvatar, findUserAvatar } from "../shared/userAvatars/userAvatars";
import { TERMINAL_THEMES, findTerminalTheme } from "../terminal/terminalThemes";
import { TerminalThemeSwatch } from "../terminal/TerminalThemeSwatch";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { SettingSection, SettingRow, SettingBlock } from "./SettingSection";
import { apiFetch, fetchJson } from "../../services/api.js";
import { RIGHT_TABS } from "../shared/TabBar";
import classes from "./SettingsDrawer.module.css";

interface ProxyRegion { id: string; label: string; url: string }

export function GeneralSettingsTab() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";

  const authToken = useSettingsStore((s) => s.authToken);
  const setAuthToken = useSettingsStore((s) => s.setAuthToken);
  const codeWordWrap = useSettingsStore((s) => s.codeWordWrap);
  const defaultPlanMode = useSettingsStore((s) => s.defaultPlanMode);
  const notifyOnResponse = useSettingsStore((s) => s.notifyOnResponse);
  const terminalTheme = useSettingsStore((s) => s.terminalTheme);
  const terminalFontSize = useSettingsStore((s) => s.terminalFontSize);
  const hiddenTabs = useSettingsStore((s) => s.hiddenTabs);
  const setTabHidden = useSettingsStore((s) => s.setTabHidden);
  const username = useSettingsStore((s) => s.username);
  const userAvatarId = useSettingsStore((s) => s.userAvatarId);
  const openUserAvatarPicker = useUIStore((s) => s.openUserAvatarPicker);

  const [proxyUrl, setProxyUrl] = useState("");
  const [proxyRegions, setProxyRegions] = useState<ProxyRegion[]>([]);
  const [proxyTestResult, setProxyTestResult] = useState<{ ok: boolean; ip?: string; latencyMs?: number; error?: string } | null>(null);
  const [proxyTesting, setProxyTesting] = useState(false);

  useEffect(() => {
    fetchJson<{ proxyUrl: string | null; regions: ProxyRegion[] }>("/api/vpn-gateway/proxy").then((data) => {
      if (data?.proxyUrl) setProxyUrl(data.proxyUrl);
      if (data?.regions) setProxyRegions(data.regions);
    }).catch(() => {});
  }, []);

  const saveProxy = useCallback((url: string) => {
    const trimmed = url.trim();
    apiFetch("/api/vpn-gateway/proxy", {
      method: "PUT",
      body: JSON.stringify({ proxyUrl: trimmed || null }),
    }).then(async (res) => {
      if (!res.ok) {
        setProxyTestResult({ ok: false, error: "Failed to save" });
        return;
      }
      useUIStore.getState().signalProxyChanged();
      if (trimmed) {
        setProxyTesting(true);
        setProxyTestResult(null);
        try {
          const data = await fetchJson<{ ok: boolean; ip?: string; latencyMs?: number; error?: string }>(
            "/api/vpn-gateway/proxy/test",
            { method: "POST", body: JSON.stringify({ proxyUrl: trimmed }) },
          );
          setProxyTestResult(data ?? { ok: false, error: "No response" });
        } catch {
          setProxyTestResult({ ok: false, error: "Connection test failed" });
        } finally {
          setProxyTesting(false);
        }
      } else {
        setProxyTestResult(null);
      }
    }).catch(() => {
      setProxyTestResult({ ok: false, error: "Failed to save" });
    });
  }, []);

  return (
    <>
      <SettingSection icon={<IconUser size={12} />} title="Identity">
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
      </SettingSection>

      <SettingSection
        icon={isDark ? <IconMoon size={12} /> : <IconSun size={12} />}
        title="Appearance"
      >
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
      </SettingSection>

      <SettingSection icon={<IconLayoutSidebar size={12} />} title="Panel Tabs">
        {RIGHT_TABS.filter((t) => !t.ephemeral).map((tab) => {
          const isAlwaysVisible = tab.alwaysVisible === true;
          const visible = isAlwaysVisible || !hiddenTabs.includes(tab.id);
          return (
            <SettingRow key={tab.id} label={<span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{tab.icon}{tab.label}</span>} disabled={isAlwaysVisible}>
              <SquareToggle
                checked={visible}
                onChange={(e) => setTabHidden(tab.id, !e.currentTarget.checked)}
                size="sm"
                disabled={isAlwaysVisible}
              />
            </SettingRow>
          );
        })}
      </SettingSection>

      <SettingSection icon={<IconKey size={12} />} title="Authentication">
        <SettingBlock>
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
        </SettingBlock>
      </SettingSection>

      <SettingSection icon={<IconShield size={12} />} title="VPN Proxy">
        <SettingBlock>
          {proxyRegions.length > 0 && (
            <div className={classes.proxyRegionRow}>
              {proxyRegions.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={classes.proxyRegionBtn}
                  data-active={proxyUrl === r.url || undefined}
                  onClick={() => { setProxyUrl(r.url); saveProxy(r.url); }}
                >
                  {r.label}
                </button>
              ))}
              <button
                type="button"
                className={classes.proxyRegionBtn}
                data-active={!proxyUrl || undefined}
                onClick={() => { setProxyUrl(""); saveProxy(""); }}
              >
                Off
              </button>
            </div>
          )}

          {proxyTesting && (
            <div className={classes.proxyTestResult}>
              <Loader size={8} color="teal" style={{ display: "inline-block", marginRight: 6 }} />
              Testing connection...
            </div>
          )}
          {!proxyTesting && proxyTestResult && (
            <div className={classes.proxyTestResult} data-ok={proxyTestResult.ok || undefined}>
              {proxyTestResult.ok
                ? `Exit IP: ${proxyTestResult.ip} (${proxyTestResult.latencyMs}ms)`
                : `Failed: ${proxyTestResult.error}`
              }
            </div>
          )}

          <div className={classes.proxyInfoNote}>
            Local network and SSH traffic is always direct.
          </div>
        </SettingBlock>
      </SettingSection>
    </>
  );
}
