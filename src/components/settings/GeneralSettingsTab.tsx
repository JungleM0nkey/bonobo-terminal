import { useEffect, useState, useCallback } from "react";
import { Loader, PasswordInput, Select, Switch, useMantineColorScheme, useComputedColorScheme } from "@mantine/core";
import {
  IconKey,
  IconSun,
  IconMoon,
  IconCode,
  IconShield,
  IconApi,
  IconTerminal2,
  IconLayoutSidebar,
} from "@tabler/icons-react";
import { TERMINAL_THEMES } from "../terminal/terminalThemes";
import { ApiKeysSection } from "./ApiKeysSection";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";

/** Right-panel tabs that can be toggled. Terminal is always visible. */
const PANEL_TABS = [
  { key: "terminal", label: "Terminal" },
  { key: "knowledge", label: "Graph" },
  { key: "downloads", label: "Downloads" },
  { key: "screenshots", label: "Screenshots" },
  { key: "benchmarks", label: "Benchmarks" },
  { key: "kb", label: "Knowledge Base" },
  { key: "projects", label: "Projects" },
] as const;
import { apiFetch, fetchJson } from "../../services/api.js";
import classes from "./SettingsDrawer.module.css";

interface ProxyRegion { id: string; label: string; url: string }

export function GeneralSettingsTab() {
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme("dark", { getInitialValueInEffect: true });
  const isDark = computedColorScheme === "dark";

  const authToken = useSettingsStore((s) => s.authToken);
  const setAuthToken = useSettingsStore((s) => s.setAuthToken);
  const codeWordWrap = useUIStore((s) => s.codeWordWrap);
  const terminalTheme = useUIStore((s) => s.terminalTheme);
  const terminalFontSize = useUIStore((s) => s.terminalFontSize);
  const hiddenTabs = useSettingsStore((s) => s.hiddenTabs);
  const setTabHidden = useSettingsStore((s) => s.setTabHidden);

  const [proxyUrl, setProxyUrl] = useState("");
  const [proxyRegions, setProxyRegions] = useState<ProxyRegion[]>([]);
  const [proxyTestResult, setProxyTestResult] = useState<{ ok: boolean; ip?: string; latencyMs?: number; error?: string } | null>(null);
  const [proxyTesting, setProxyTesting] = useState(false);

  // Fetch proxy config on mount
  useEffect(() => {
    fetchJson<{ proxyUrl: string | null; regions: ProxyRegion[] }>("/api/vpn-gateway/proxy").then((data) => {
      if (data?.proxyUrl) setProxyUrl(data.proxyUrl);
      if (data?.regions) setProxyRegions(data.regions);
    }).catch(() => {});
  }, []);

  // Save proxy config and optionally auto-test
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
      // Auto-test when selecting a region (not when turning off)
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
          checked={codeWordWrap}
          onChange={(e) => useUIStore.getState().setCodeWordWrap(e.currentTarget.checked)}
          size="sm"
        />
      </div>

      <div className={classes.sectionDivider} />

      <div className={classes.sectionLabel}>
        <span className={classes.sectionLabelIcon}><IconLayoutSidebar size={13} /></span>
        Panel Tabs
      </div>
      {PANEL_TABS.map((tab) => {
        const isTerminal = tab.key === "terminal";
        const visible = isTerminal || !hiddenTabs.includes(tab.key);
        return (
          <div className={classes.settingRow} key={tab.key}>
            <span className={classes.settingLabel} style={isTerminal ? { opacity: 0.4 } : undefined}>{tab.label}</span>
            <Switch
              checked={visible}
              onChange={(e) => setTabHidden(tab.key, !e.currentTarget.checked)}
              size="sm"
              disabled={isTerminal}
            />
          </div>
        );
      })}

      <div className={classes.sectionDivider} />

      <div className={classes.sectionLabel}>
        <span className={classes.sectionLabelIcon}><IconTerminal2 size={13} /></span>
        Terminal
      </div>
      <div className={classes.settingRow}>
        <span className={classes.settingLabel}>Theme</span>
        <Select
          size="xs"
          w={140}
          radius={0}
          data={TERMINAL_THEMES.map((t) => ({ value: t.id, label: t.label }))}
          value={terminalTheme}
          onChange={(v) => v && useUIStore.getState().setTerminalTheme(v)}
          allowDeselect={false}
          styles={{ input: { fontFamily: "var(--font-mono)", fontSize: 11 } }}
        />
      </div>
      <div className={classes.settingRow}>
        <span className={classes.settingLabel}>Font size</span>
        <Select
          size="xs"
          w={80}
          radius={0}
          data={["10", "11", "12", "13", "14", "15", "16", "18", "20"]}
          value={String(terminalFontSize)}
          onChange={(v) => v && useUIStore.getState().setTerminalFontSize(Number(v))}
          allowDeselect={false}
          styles={{ input: { fontFamily: "var(--font-mono)", fontSize: 11 } }}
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

      <div className={classes.sectionDivider} />

      <div className={classes.sectionLabel}>
        <span className={classes.sectionLabelIcon}><IconShield size={13} /></span>
        VPN Proxy
      </div>

      {/* Region buttons */}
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

      {/* Test result / loading */}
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

      {/* LAN bypass info */}
      <div className={classes.proxyInfoNote}>
        Local network and SSH traffic is always direct.
      </div>
    </>
  );
}
