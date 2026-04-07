import { useEffect, useState, useRef, useCallback } from "react";
import { Drawer, Loader, PasswordInput, Select, Switch, TextInput, useMantineColorScheme, useComputedColorScheme } from "@mantine/core";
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
  IconBrain,
  IconShield,
  IconTerminal2,
} from "@tabler/icons-react";
import { ModelPanel } from "./ModelPanel";
import { TERMINAL_THEMES } from "../terminal/terminalThemes";
import { ExternalSourceSettings } from "./ExternalSourceSettings";
import { InfrastructureSettings } from "./InfrastructureSettings";
import { BuiltinToolsSection } from "./BuiltinToolsSection";
import { ToolBudgetBar } from "./ToolBudgetBar";
import { VideoModelSelector } from "./VideoModelSelector";
import { ApiKeysSection } from "./ApiKeysSection";
import { AgentsPanel } from "./AgentsPanel";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { apiFetch, fetchJson } from "../../services/api.js";
import { onAuthRequired } from "../../utils/events.js";
import classes from "./SettingsDrawer.module.css";

interface ProxyRegion { id: string; label: string; url: string }

type SettingsTab = "local" | "remote" | "toolbox" | "agents" | "general";

type TabDef = { id: SettingsTab; label: string; icon: React.ReactNode };

const INFERENCE_TABS: TabDef[] = [
  { id: "local", label: "Local", icon: <IconCpu size={13} /> },
  { id: "remote", label: "Remote", icon: <IconCloud size={13} /> },
];

const OTHER_TABS: TabDef[] = [
  { id: "toolbox", label: "Toolbox", icon: <IconTools size={14} /> },
  { id: "agents", label: "Agents", icon: <IconBrain size={14} /> },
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
  const codeWordWrap = useUIStore((s) => s.codeWordWrap);
  const terminalTheme = useUIStore((s) => s.terminalTheme);
  const terminalFontSize = useUIStore((s) => s.terminalFontSize);
  const [proxyUrl, setProxyUrl] = useState("");
  const [proxyScope, setProxyScope] = useState("all");
  const [proxyRegions, setProxyRegions] = useState<ProxyRegion[]>([]);
  const [proxyLoaded, setProxyLoaded] = useState(false);
  const [proxyTestResult, setProxyTestResult] = useState<{ ok: boolean; ip?: string; latencyMs?: number; error?: string } | null>(null);
  const [proxyTesting, setProxyTesting] = useState(false);

  // Fetch proxy config on mount
  useEffect(() => {
    fetchJson<{ proxyUrl: string | null; scope: string; regions: ProxyRegion[] }>("/api/vpn-gateway/proxy").then((data) => {
      if (data?.proxyUrl) setProxyUrl(data.proxyUrl);
      if (data?.scope) setProxyScope(data.scope);
      if (data?.regions) setProxyRegions(data.regions);
      setProxyLoaded(true);
    }).catch(() => setProxyLoaded(true));
  }, []);

  // Save proxy config
  const saveProxy = useCallback((url?: string, scope?: string) => {
    const body: Record<string, unknown> = {};
    if (url !== undefined) body.proxyUrl = url.trim() || null;
    if (scope !== undefined) body.scope = scope;
    apiFetch("/api/vpn-gateway/proxy", {
      method: "PUT",
      body: JSON.stringify(body),
    }).then((res) => {
      if (!res.ok) setProxyTestResult({ ok: false, error: "Failed to save" });
      else useUIStore.getState().signalProxyChanged();
    }).catch(() => {
      setProxyTestResult({ ok: false, error: "Failed to save" });
    });
    setProxyTestResult(null);
  }, []);

  // Test proxy connectivity
  const testProxy = useCallback(async () => {
    if (!proxyUrl.trim()) return;
    setProxyTesting(true);
    setProxyTestResult(null);
    try {
      const data = await fetchJson<{ ok: boolean; ip?: string; latencyMs?: number; error?: string }>(
        "/api/vpn-gateway/proxy/test",
        { method: "POST", body: JSON.stringify({ proxyUrl: proxyUrl.trim() }) },
      );
      setProxyTestResult(data ?? { ok: false, error: "No response" });
    } catch {
      setProxyTestResult({ ok: false, error: "Request failed" });
    } finally {
      setProxyTesting(false);
    }
  }, [proxyUrl]);

  // Apply requested tab when settings opens with a specific tab target
  useEffect(() => {
    if (settingsOpen && settingsRequestedTab) {
      const valid: SettingsTab[] = ["local", "remote", "toolbox", "agents", "general"];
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

        {activeTab === "agents" && <AgentsPanel />}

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
                checked={codeWordWrap}
                onChange={(e) => useUIStore.getState().setCodeWordWrap(e.currentTarget.checked)}
                size="sm"
              />
            </div>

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

            {/* Region quick-select */}
            {proxyRegions.length > 0 && (
              <div className={classes.settingRow} style={{ gap: 4, flexWrap: "wrap" }}>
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

            {/* Custom URL */}
            <TextInput
              value={proxyUrl}
              onChange={(e) => { setProxyUrl(e.currentTarget.value); setProxyTestResult(null); }}
              onBlur={(e) => {
                // Skip save if focus is moving to a region button (blur fires before click)
                if (e.relatedTarget instanceof HTMLButtonElement) return;
                saveProxy(proxyUrl);
              }}
              placeholder={proxyLoaded ? "http://proxy:port" : "Loading..."}
              size="xs"
              styles={{
                input: {
                  fontFamily: "var(--font-mono)",
                  fontSize: "10px",
                  borderRadius: 0,
                },
              }}
              rightSection={
                proxyTesting
                  ? <Loader size={10} />
                  : proxyUrl.trim()
                    ? <button type="button" className={classes.proxyTestBtn} onClick={testProxy}>Test</button>
                    : null
              }
              rightSectionWidth={proxyUrl.trim() ? 40 : 0}
            />

            {/* Test result */}
            {proxyTestResult && (
              <div className={classes.proxyTestResult} data-ok={proxyTestResult.ok || undefined}>
                {proxyTestResult.ok
                  ? `Exit IP: ${proxyTestResult.ip} (${proxyTestResult.latencyMs}ms)`
                  : `Failed: ${proxyTestResult.error}`
                }
              </div>
            )}

            {/* Scope selector */}
            <Select
              value={proxyScope}
              onChange={(v) => { if (v) { setProxyScope(v); saveProxy(undefined, v); } }}
              data={[
                { value: "all", label: "All outbound requests" },
                { value: "web", label: "Web scraping only" },
                { value: "llm", label: "Remote LLM APIs only" },
              ]}
              size="xs"
              description="Which requests go through the proxy"
              styles={{
                input: { fontFamily: "var(--font-mono)", fontSize: "10px", borderRadius: 0 },
              }}
            />
          </>
        )}
      </div>
    </Drawer>
  );
}
