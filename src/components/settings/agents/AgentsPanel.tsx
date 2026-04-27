import { useState, useEffect, useCallback } from "react";
import { Tooltip, Loader, Select } from "@bonobo/ui";
import { IconRefresh } from "@tabler/icons-react";
import { apiFetch, fetchJson } from "../../../services/api.js";
import { ModelAvatar } from "../../shared/ModelAvatar.js";
import classes from "./AgentsPanel.module.css";

interface AgentInfo {
  id: string;
  name: string;
  description: string;
  model: string;
  defaultModel: string;
  host: string;
  hostLabel: string;
  status: "online" | "offline";
  envVar: string;
  changed: boolean;
}

export function AgentsPanel() {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [loading, setLoading] = useState(true);
  // Cache of available models per host URL
  const [hostModels, setHostModels] = useState<Record<string, Array<{ name: string; size: number }>>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const fetchAgents = useCallback(async () => {
    try {
      const data = await fetchJson<{ agents: AgentInfo[] }>("/api/agents");
      if (data?.agents) {
        setAgents(data.agents);
        // Fetch available models for each unique host
        const hosts = [...new Set(data.agents.map((a) => a.host))];
        const modelResults: Record<string, Array<{ name: string; size: number }>> = {};
        await Promise.all(
          hosts.map(async (host) => {
            try {
              const res = await fetchJson<{ models: Array<{ name: string; size: number }> }>(
                `/api/agents/ollama-models?host=${encodeURIComponent(host)}`
              );
              modelResults[host] = res?.models ?? [];
            } catch {
              modelResults[host] = [];
            }
          })
        );
        setHostModels(modelResults);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAgents(); }, [fetchAgents]);

  const handleModelChange = useCallback(async (agentId: string, model: string | null) => {
    if (!model) return;
    setSaving(agentId);
    try {
      await apiFetch(`/api/agents/${agentId}`, {
        method: "PUT",
        body: JSON.stringify({ model }),
      });
      setAgents((prev) =>
        prev.map((a) => a.id === agentId ? { ...a, model, changed: model !== a.defaultModel } : a)
      );
    } catch (err) {
      console.error("Failed to save agent model:", err);
    } finally {
      setSaving(null);
    }
  }, []);

  const handleReset = useCallback(async (agentId: string) => {
    const agent = agents.find((a) => a.id === agentId);
    if (!agent) return;
    setSaving(agentId);
    try {
      await apiFetch(`/api/agents/${agentId}`, { method: "DELETE" });
      setAgents((prev) =>
        prev.map((a) => a.id === agentId ? { ...a, model: a.defaultModel, changed: false } : a)
      );
    } catch (err) {
      console.error("Failed to reset agent:", err);
    } finally {
      setSaving(null);
    }
  }, [agents]);

  if (loading) {
    return (
      <div className={classes.root}>
        <Loader size="xs" />
      </div>
    );
  }

  // Group agents by host for visual grouping
  const hostGroups: { hostLabel: string; host: string; agents: AgentInfo[] }[] = [];
  const seen = new Set<string>();
  for (const a of agents) {
    if (!seen.has(a.host)) {
      seen.add(a.host);
      hostGroups.push({
        hostLabel: a.hostLabel,
        host: a.host,
        agents: agents.filter((x) => x.host === a.host),
      });
    }
  }

  return (
    <div className={classes.root}>
      {hostGroups.map(({ hostLabel, host, agents: groupAgents }) => (
        <div key={host}>
          {/* Group header */}
          <div className={classes.presetList}>
            <span className={classes.groupStatus} style={{ padding: "6px 10px 4px" }}>
              <span
                className={classes.statusPulse}
                data-status={groupAgents.some((a) => a.status === "online") ? "running" : "error"}
              />
              {hostLabel}
              <span className={classes.statusTextMuted}>
                {` · ${(hostModels[host] ?? []).length} models`}
              </span>
            </span>

            {/* Agent cards */}
            {groupAgents.map((agent) => {
              const models = hostModels[host] ?? [];
              const sizeMap = new Map(models.map((m) => [m.name, m.size]));
              const formatSize = (bytes: number) => {
                if (bytes <= 0) return "";
                if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
                return `${(bytes / 1e6).toFixed(0)} MB`;
              };
              // Build dropdown data
              const allNames = [...new Set([...models.map((m) => m.name), agent.model, agent.defaultModel])].sort();
              const selectData = allNames.map((name) => ({ value: name, label: name }));

              return (
                <div
                  key={agent.id}
                  className={classes.presetItem}
                  style={{ cursor: "default", display: "flex", flexDirection: "column", alignItems: "stretch", gap: 6, padding: "8px 10px" }}
                >
                  {/* Row 1: name + reset button */}
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <ModelAvatar presetLabel={agent.model || agent.name} size={16} />
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 600 }}>
                      {agent.name}
                    </span>
                    {agent.changed && (
                      <Tooltip label="Reset to default">
                        <button
                          type="button"
                          onClick={() => handleReset(agent.id)}
                          style={{
                            background: "none",
                            border: "none",
                            cursor: "pointer",
                            color: "var(--bonobo-color-dimmed)",
                            padding: 0,
                            display: "flex",
                            alignItems: "center",
                            marginLeft: "auto",
                          }}
                        >
                          <IconRefresh size={12} />
                        </button>
                      </Tooltip>
                    )}
                  </div>

                  {/* Row 2: description */}
                  <div style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 10,
                    color: "var(--bonobo-color-dimmed)",
                    lineHeight: 1.3,
                  }}>
                    {agent.description}
                  </div>

                  {/* Row 3: model selector */}
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <Select
                      size="xs"
                      w="100%"
                      radius={0}
                      data={selectData}
                      value={agent.model}
                      onChange={(v) => handleModelChange(agent.id, v)}
                      searchable
                      allowDeselect={false}
                      renderOption={({ option }) => {
                        const sz = sizeMap.get(option.value);
                        return (
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%", gap: 8 }}>
                            <span>{option.value}</span>
                            {sz ? (
                              <span style={{ fontSize: 9, color: "var(--bonobo-color-dimmed)", opacity: 0.6, flexShrink: 0 }}>
                                {formatSize(sz)}
                              </span>
                            ) : null}
                          </div>
                        );
                      }}
                      styles={{
                        input: {
                          fontFamily: "var(--font-mono)",
                          fontSize: 10,
                          borderRadius: 0,
                          cursor: "pointer",
                        },
                      }}
                      rightSection={saving === agent.id ? <Loader size={10} /> : undefined}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
