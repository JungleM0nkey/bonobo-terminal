import { useCallback, useEffect, useState } from "react";
import { apiFetch, fetchJson } from "../../services/api.js";

export interface AgentInfo {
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

export interface OllamaModel {
  name: string;
  size: number;
}

export interface AgentHostGroup {
  host: string;
  hostLabel: string;
  agents: AgentInfo[];
  /** Live Ollama catalog for this host — empty array if the host is
   *  unreachable. Drives the model `<Select>` options on each row. */
  models: OllamaModel[];
}

export interface UseAgentsReturn {
  groups: AgentHostGroup[];
  loading: boolean;
  refreshing: Record<string, boolean>;
  /** Per-agent saving flag keyed by agent id. Multi-slot so concurrent
   *  saves on different agents (or rapid Select/Reset on the same row)
   *  each keep their own spinner visible until the request resolves. */
  saving: Record<string, boolean>;
  /** Re-fetch agents + Ollama model lists. The `host` argument only
   *  drives the per-section spinner — the backend has no per-host
   *  filtering, so this always does a full /api/agents call. */
  refresh: (host: string) => Promise<void>;
  setModel: (agentId: string, model: string) => Promise<void>;
  resetModel: (agentId: string) => Promise<void>;
}

/**
 * Single source of truth for the Agents tab. Fetches the agent catalog +
 * per-host Ollama model lists on mount; exposes per-section refresh and
 * per-row model edit actions. Grouping by host is computed here so the
 * panel stays a pure layout shell.
 */
export function useAgents(): UseAgentsReturn {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [hostModels, setHostModels] = useState<Record<string, OllamaModel[]>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  const markSaving = (agentId: string, isSaving: boolean) => {
    setSaving((prev) => {
      if (!isSaving) {
        if (!prev[agentId]) return prev;
        const next = { ...prev };
        delete next[agentId];
        return next;
      }
      return { ...prev, [agentId]: true };
    });
  };

  const fetchAll = useCallback(async () => {
    try {
      const data = await fetchJson<{ agents: AgentInfo[] }>("/api/agents");
      if (!data?.agents) {
        setAgents([]);
        return;
      }
      setAgents(data.agents);

      const hosts = [...new Set(data.agents.map((a) => a.host))];
      const modelResults: Record<string, OllamaModel[]> = {};
      await Promise.all(
        hosts.map(async (host) => {
          try {
            const res = await fetchJson<{ models: OllamaModel[] }>(
              `/api/agents/ollama-models?host=${encodeURIComponent(host)}`,
            );
            modelResults[host] = res?.models ?? [];
          } catch {
            modelResults[host] = [];
          }
        }),
      );
      setHostModels(modelResults);
    } catch (e) {
      console.debug("[useAgents] fetch failed:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const refresh = useCallback(
    async (host: string) => {
      setRefreshing((prev) => ({ ...prev, [host]: true }));
      try {
        await fetchAll();
      } finally {
        setRefreshing((prev) => ({ ...prev, [host]: false }));
      }
    },
    [fetchAll],
  );

  const setModel = useCallback(async (agentId: string, model: string) => {
    markSaving(agentId, true);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}`, {
        method: "PUT",
        body: JSON.stringify({ model }),
      });
      if (!res.ok) {
        console.error(`[useAgents] setModel ${agentId} → ${res.status}`);
        return;
      }
      setAgents((prev) =>
        prev.map((a) =>
          a.id === agentId
            ? { ...a, model, changed: model !== a.defaultModel }
            : a,
        ),
      );
    } catch (e) {
      console.error("[useAgents] setModel failed:", e);
    } finally {
      markSaving(agentId, false);
    }
  }, []);

  const resetModel = useCallback(async (agentId: string) => {
    markSaving(agentId, true);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        console.error(`[useAgents] resetModel ${agentId} → ${res.status}`);
        return;
      }
      setAgents((prev) =>
        prev.map((a) =>
          a.id === agentId ? { ...a, model: a.defaultModel, changed: false } : a,
        ),
      );
    } catch (e) {
      console.error("[useAgents] resetModel failed:", e);
    } finally {
      markSaving(agentId, false);
    }
  }, []);

  // Group by host, preserving the order in which hosts first appear.
  const groups: AgentHostGroup[] = [];
  const seen = new Set<string>();
  for (const a of agents) {
    if (seen.has(a.host)) continue;
    seen.add(a.host);
    groups.push({
      host: a.host,
      hostLabel: a.hostLabel,
      agents: agents.filter((x) => x.host === a.host),
      models: hostModels[a.host] ?? [],
    });
  }

  return { groups, loading, refreshing, saving, refresh, setModel, resetModel };
}
