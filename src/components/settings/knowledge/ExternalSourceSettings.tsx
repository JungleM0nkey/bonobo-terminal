import { useState, useEffect, useCallback, useRef } from "react";
import { apiFetch, fetchJson } from "../../../services/api.js";
import type {
  McpServerInfo,
  CliToolLayerStatus,
} from "../../../types/api.js";
import { SettingsSkeleton } from "../shared/SettingsSkeleton.js";
import { ExternalMcpSection } from "./ExternalMcpSection.js";
import { ExternalCliApiSection } from "./ExternalCliApiSection.js";
import { ExternalCliMcpSection } from "./ExternalCliMcpSection.js";
import { AddSourceModal, type AddSourceType } from "./AddSourceModal.js";

type AccessLevels = Record<string, "read-only" | "read-write">;

interface ExternalSourceSettingsProps {
  /** Search string from the toolbox-tab top-level filter. Forwarded to each
   *  child section so the right "no matches" empty state appears per-section. */
  filterQuery?: string;
  /** Bump to force a refetch of MCP/CLI state — used by profile restore so
   *  the per-tool toggles + per-server trustAnnotations re-render against
   *  the freshly-applied profile. */
  refreshKey?: number;
}

/**
 * Orchestrator for the three external-source sections in the toolbox tab.
 * Owns the data-fetch lifecycle, the add-source modal, and the per-MCP-tool
 * disabled-list write path. Per-tool writes are serialized through `inflight`
 * so two rapid toggles don't race against each other on the read-modify-write
 * (the orchestrator already knows the current set, so we don't even GET — we
 * just compute next from local state and PUT).
 */
export function ExternalSourceSettings({ filterQuery = "", refreshKey }: ExternalSourceSettingsProps) {
  const [mcpServers, setMcpServers] = useState<McpServerInfo[]>([]);
  const [cliStatus, setCliStatus] = useState<CliToolLayerStatus | null>(null);
  const [accessLevels, setAccessLevels] = useState<AccessLevels>({});
  const [addModalType, setAddModalType] = useState<AddSourceType | null>(null);
  // Tracks the initial fetch only — subsequent refreshes (toggles, profile
  // restore via `refreshKey`) keep the already-rendered sections visible so
  // user state doesn't flash to a skeleton on every reconciliation.
  const [initialLoading, setInitialLoading] = useState(true);

  // Serializes mcp tool-state PUTs so a rapid second toggle doesn't fire
  // before the first response settles. Each call awaits the previous chain.
  const mcpInflight = useRef<Promise<unknown>>(Promise.resolve());
  // Mirror of mcpServers so the queued PUT thunk reads the latest list
  // without a stale closure or a setState-as-reader hack.
  const mcpServersRef = useRef<McpServerInfo[]>([]);

  const fetchAll = useCallback(async () => {
    try {
      const [mcpData, cliData, accessData] = await Promise.all([
        fetchJson<McpServerInfo[]>("/api/mcp/servers"),
        fetchJson<CliToolLayerStatus>("/api/system/cli-tools"),
        fetchJson<AccessLevels>("/api/system/cli-tools/access-levels"),
      ]);
      if (mcpData) {
        setMcpServers(mcpData);
        mcpServersRef.current = mcpData;
      }
      if (cliData) setCliStatus(cliData);
      if (accessData) setAccessLevels(accessData);
    } catch (e) {
      console.debug("[ExternalSourceSettings] failed to fetch:", e);
    } finally {
      setInitialLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll, refreshKey]);

  const refreshCliTools = async () => {
    try {
      await apiFetch("/api/system/cli-tools/refresh", { method: "POST" });
      await fetchAll();
    } catch (e) {
      console.debug("[ExternalSourceSettings] CLI refresh failed:", e);
    }
  };

  /** Per-MCP-tool toggle. Computes the new disabled list from local state
   *  (no GET round-trip), serializes through `mcpInflight`, optimistically
   *  updates the UI before the network call resolves, then refetches the
   *  authoritative state on completion. Multiple rapid toggles queue
   *  cleanly behind each other instead of racing.
   */
  const toggleMcpTool = useCallback(
    (serverName: string, toolName: string, nextEnabled: boolean) => {
      // Optimistic local update — both React state (for re-render) and the
      // ref mirror (for the queued PUT thunk to read without staleness).
      const next = mcpServersRef.current.map((s) =>
        s.name === serverName
          ? {
              ...s,
              tools: s.tools.map((t) =>
                t.name === toolName ? { ...t, enabled: nextEnabled } : t,
              ),
            }
          : s,
      );
      mcpServersRef.current = next;
      setMcpServers(next);

      mcpInflight.current = mcpInflight.current.then(async () => {
        // Recompute the full disabled list from the latest ref snapshot —
        // any toggles queued behind us have already updated the ref, so
        // each PUT carries the most recent intent.
        const disabled: string[] = [];
        for (const server of mcpServersRef.current) {
          for (const tool of server.tools) {
            if (!tool.enabled) disabled.push(`${server.name}::${tool.name}`);
          }
        }

        try {
          await apiFetch("/api/mcp/tools-state", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ disabled }),
          });
        } catch (e) {
          console.debug("[ExternalSourceSettings] tools-state PUT failed:", e);
        }
        // Refetch to reconcile with whatever the server actually persisted
        // (it may have stripped entries pointing at unknown servers).
        await fetchAll();
      });
    },
    [fetchAll],
  );

  if (initialLoading) {
    return <SettingsSkeleton label="Loading external sources" />;
  }

  return (
    <>
      <ExternalMcpSection
        servers={mcpServers}
        filterQuery={filterQuery}
        onAdd={() => setAddModalType("mcp")}
        onRefreshAll={fetchAll}
        onChanged={fetchAll}
        onToolToggle={toggleMcpTool}
      />
      <ExternalCliApiSection
        profiles={cliStatus?.ocli.profiles ?? []}
        accessLevels={accessLevels}
        filterQuery={filterQuery}
        onAdd={() => setAddModalType("cli")}
        onRefresh={refreshCliTools}
      />
      <ExternalCliMcpSection
        sources={cliStatus?.mcp2cli.sources ?? []}
        accessLevels={accessLevels}
        filterQuery={filterQuery}
        onRefresh={refreshCliTools}
        onChanged={fetchAll}
      />

      {addModalType && (
        <AddSourceModal
          initialType={addModalType}
          onClose={() => setAddModalType(null)}
          onAdded={() => {
            setAddModalType(null);
            fetchAll();
          }}
        />
      )}
    </>
  );
}
