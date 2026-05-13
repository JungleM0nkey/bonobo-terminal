import { useState, useEffect, useCallback } from "react";
import { Button, Modal, Select, TextInput } from "@bonobo/ui";
import {
  IconPlugOff,
  IconRefresh,
  IconChevronRight,
  IconTrash,
} from "@tabler/icons-react";
import { apiFetch, fetchJson } from "../../../services/api";
import type { McpServerInfo, OcliProfile, Mcp2cliSource, CliToolLayerStatus } from "../../../types/api.js";
import classes from "./ExternalSourceSettings.module.css";

type AccessLevels = Record<string, "read-only" | "read-write">;

/** Unified source item for the flat list */
type SourceItem =
  | { kind: "mcp"; name: string; connected: boolean; tools: Array<{ name: string; description?: string }> }
  | { kind: "cli-api"; name: string; profile: OcliProfile }
  | { kind: "cli-mcp"; name: string; source: Mcp2cliSource };

/* ── Props ────────────────────────────────────────────────────── */

interface ExternalSourceSettingsProps {
  addModalOpen: boolean;
  onCloseAddModal: () => void;
  /** Search string from the toolbox-tab top-level filter. When non-empty,
   *  the list filters by source name OR (for MCP) by tool name/description. */
  filterQuery?: string;
}

/* ── Component ────────────────────────────────────────────────── */

export function ExternalSourceSettings({ addModalOpen, onCloseAddModal, filterQuery = "" }: ExternalSourceSettingsProps) {
  const [mcpServers, setMcpServers] = useState<McpServerInfo[]>([]);
  const [cliStatus, setCliStatus] = useState<CliToolLayerStatus | null>(null);
  const [accessLevels, setAccessLevels] = useState<AccessLevels>({});
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [mcpData, cliData, accessData] = await Promise.all([
        fetchJson<McpServerInfo[]>("/api/mcp/servers"),
        fetchJson<CliToolLayerStatus>("/api/system/cli-tools"),
        fetchJson<AccessLevels>("/api/system/cli-tools/access-levels"),
      ]);
      if (mcpData) setMcpServers(mcpData);
      if (cliData) setCliStatus(cliData);
      if (accessData) setAccessLevels(accessData);
    } catch (e) {
      console.debug("[ExternalSourceSettings] failed to fetch:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  /* ── MCP actions ─────────────────────────────────────────── */

  const refreshMcpServer = async (serverName: string) => {
    try {
      const res = await apiFetch(
        `/api/mcp/servers/${encodeURIComponent(serverName)}/test`,
        { method: "POST" },
      );
      if (res.ok) await fetchAll();
    } catch (e) {
      console.debug("[ExternalSourceSettings] MCP test failed:", e);
    }
  };

  const disconnectMcpServer = async (serverName: string) => {
    try {
      await apiFetch(`/api/mcp/servers/${encodeURIComponent(serverName)}`, {
        method: "DELETE",
      });
      await fetchAll();
    } catch (e) {
      console.debug("[ExternalSourceSettings] MCP disconnect failed:", e);
    }
  };

  /* ── CLI actions ─────────────────────────────────────────── */

  const refreshCliTools = async () => {
    try {
      await apiFetch("/api/system/cli-tools/refresh", { method: "POST" });
      await fetchAll();
    } catch (e) {
      console.debug("[ExternalSourceSettings] CLI refresh failed:", e);
    }
  };

  const removeCliSource = async (name: string) => {
    try {
      await apiFetch(`/api/system/cli-tools/sources/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      await fetchAll();
    } catch (e) {
      console.debug("[ExternalSourceSettings] CLI source remove failed:", e);
    }
  };

  /* ── Expand/collapse ─────────────────────────────────────── */

  const toggleExpanded = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  /* ── Build flat source list ──────────────────────────────── */

  const allItems: SourceItem[] = [
    ...mcpServers.map((s): SourceItem => ({
      kind: "mcp",
      name: s.name,
      connected: s.connected,
      tools: s.tools,
    })),
    ...(cliStatus?.ocli.profiles ?? []).map((p): SourceItem => ({
      kind: "cli-api",
      name: p.name,
      profile: p,
    })),
    ...(cliStatus?.mcp2cli.sources ?? []).map((s): SourceItem => ({
      kind: "cli-mcp",
      name: s.name,
      source: s,
    })),
  ];

  // Apply the toolbox-tab filter. An MCP source matches if either its name
  // or any of its discovered tools matches; CLI sources match only by name
  // (we don't surface their tool list in the row's collapsed state).
  const q = filterQuery.trim().toLowerCase();
  const items: SourceItem[] = q
    ? allItems.filter((it) => {
        if (it.name.toLowerCase().includes(q)) return true;
        if (it.kind === "mcp") {
          return it.tools.some(
            (t) =>
              t.name.toLowerCase().includes(q) ||
              (t.description?.toLowerCase().includes(q) ?? false)
          );
        }
        return false;
      })
    : allItems;

  /* ── Render ──────────────────────────────────────────────── */

  return (
    <>
      {items.length > 0 ? (
        <div className={classes.sourceList}>
          {items.map((item) => {
            const key = `${item.kind}-${item.name}`;
            const isOpen = expanded.has(key);

            return (
              <div key={key} className={classes.sourceCard}>
                <div className={classes.sourceHeader}>
                  <div
                    className={classes.sourceInfo}
                    onClick={() => toggleExpanded(key)}
                  >
                    <span
                      className={classes.sourceChevron}
                      data-open={isOpen || undefined}
                    >
                      <IconChevronRight size={11} />
                    </span>
                    <div className={classes.sourceNameRow}>
                      <div className={classes.sourceNameLine}>
                        <span className={classes.sourceName}>{item.name}</span>
                        {item.kind === "mcp" && (
                          <span
                            className={classes.statusDot}
                            data-connected={item.connected || undefined}
                            data-disconnected={!item.connected || undefined}
                            title={item.connected ? "Connected" : "Disconnected"}
                          />
                        )}
                      </div>
                      {item.kind === "mcp" && (
                        <span className={classes.sourceToolCount}>
                          {item.tools.length} tool{item.tools.length !== 1 ? "s" : ""}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className={classes.sourceBadges}>
                    {(item.kind === "cli-api" || item.kind === "cli-mcp") && accessLevels[item.name] && (
                      <span
                        className={classes.accessBadge}
                        data-level={accessLevels[item.name]}
                      >
                        {accessLevels[item.name]}
                      </span>
                    )}
                    <span
                      className={classes.typeBadge}
                      data-type={item.kind === "mcp" ? "mcp" : "cli"}
                    >
                      {item.kind === "mcp" ? "mcp" : "cli"}
                    </span>
                  </div>
                  <div className={classes.sourceActions}>
                    {/* Refresh */}
                    <button
                      type="button"
                      className={classes.sourceActionBtn}
                      onClick={() => {
                        if (item.kind === "mcp") refreshMcpServer(item.name);
                        else refreshCliTools();
                      }}
                      title="Refresh"
                    >
                      <IconRefresh size={13} />
                    </button>
                    {/* Remove / Disconnect */}
                    {item.kind === "mcp" && (
                      <button
                        type="button"
                        className={classes.sourceActionBtn}
                        data-danger
                        onClick={() => disconnectMcpServer(item.name)}
                        title="Disconnect"
                      >
                        <IconPlugOff size={13} />
                      </button>
                    )}
                    {item.kind === "cli-mcp" && (
                      <button
                        type="button"
                        className={classes.sourceActionBtn}
                        data-danger
                        onClick={() => removeCliSource(item.name)}
                        title="Remove"
                      >
                        <IconTrash size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {/* ── Expanded content ──────────────────────── */}
                {isOpen && item.kind === "mcp" && (
                  <div className={classes.toolList}>
                    {item.tools.length === 0 ? (
                      <span className={classes.emptyTools}>No tools discovered</span>
                    ) : (
                      item.tools.map((tool) => (
                        <div key={tool.name} className={classes.toolRow}>
                          <span className={classes.toolName}>{tool.name}</span>
                          {tool.description && (
                            <span className={classes.toolDesc}>{tool.description}</span>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
                {isOpen && item.kind === "cli-api" && (
                  <div className={classes.detailList}>
                    <div className={classes.detailRow}>
                      <span className={classes.detailKey}>url</span>
                      <span className={classes.detailVal}>{item.profile.apiBaseUrl}</span>
                    </div>
                    {item.profile.authType && (
                      <div className={classes.detailRow}>
                        <span className={classes.detailKey}>auth</span>
                        <span className={classes.detailVal}>{item.profile.authType}</span>
                      </div>
                    )}
                    {item.profile.specUrl && (
                      <div className={classes.detailRow}>
                        <span className={classes.detailKey}>spec</span>
                        <span className={classes.detailVal}>{item.profile.specUrl}</span>
                      </div>
                    )}
                  </div>
                )}
                {isOpen && item.kind === "cli-mcp" && (
                  <div className={classes.detailList}>
                    <div className={classes.detailRow}>
                      <span className={classes.detailKey}>url</span>
                      <span className={classes.detailVal}>{item.source.url}</span>
                    </div>
                    <div className={classes.detailRow}>
                      <span className={classes.detailKey}>transport</span>
                      <span className={classes.detailVal}>{item.source.transport}</span>
                    </div>
                    {item.source.authHeader && (
                      <div className={classes.detailRow}>
                        <span className={classes.detailKey}>auth</span>
                        <span className={classes.detailVal}>{item.source.authHeader}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        !loading && <div className={classes.empty}>No external sources configured.</div>
      )}

      {addModalOpen && (
        <AddSourceModal
          onClose={onCloseAddModal}
          onAdded={() => {
            onCloseAddModal();
            fetchAll();
          }}
        />
      )}
    </>
  );
}

/* ── Unified Add Modal ───────────────────────────────────────── */

type AddType = "mcp" | "cli";

function AddSourceModal({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: () => void;
}) {
  const [addType, setAddType] = useState<AddType>("mcp");

  // MCP fields
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<string | null>("sse");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");

  // CLI fields
  const [cliName, setCliName] = useState("");
  const [cliUrl, setCliUrl] = useState("");
  const [cliTransport, setCliTransport] = useState<string | null>("auto");
  const [cliAuthHeader, setCliAuthHeader] = useState("");

  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Clear error when switching type
  const switchType = (type: AddType) => {
    setAddType(type);
    setError(null);
  };

  const canSubmitMcp = mcpName && (mcpTransport === "sse" ? !!mcpUrl : !!mcpCommand);
  const canSubmitCli = cliName.trim() && cliUrl.trim();
  const canSubmit = addType === "mcp" ? canSubmitMcp : canSubmitCli;

  const handleSubmit = async () => {
    setAdding(true);
    setError(null);
    try {
      if (addType === "mcp") {
        const body: Record<string, unknown> = { name: mcpName, transport: mcpTransport };
        if (mcpTransport === "sse") {
          body.url = mcpUrl;
        } else {
          body.command = mcpCommand;
          if (mcpArgs.trim()) body.args = mcpArgs.split(/\s+/).filter(Boolean);
        }

        const res = await apiFetch("/api/mcp/servers", {
          method: "POST",
          body: JSON.stringify(body),
        });

        if (!res.ok) {
          const data = await res.json();
          setError(data.error || `Failed (${res.status})`);
          return;
        }
      } else {
        const body: Record<string, unknown> = {
          name: cliName.trim(),
          url: cliUrl.trim(),
          transport: cliTransport ?? "auto",
        };
        if (cliAuthHeader.trim()) body.authHeader = cliAuthHeader.trim();

        const res = await apiFetch("/api/system/cli-tools/sources", {
          method: "POST",
          body: JSON.stringify(body),
        });

        if (!res.ok) {
          const data = await res.json();
          setError(data.error || `Failed (${res.status})`);
          return;
        }
      }

      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed");
    } finally {
      setAdding(false);
    }
  };

  const inputStyles = {
    input: {
      borderRadius: 0,
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: "12px",
    },
  };

  return (
    <Modal opened onClose={onClose} title="Add Source" size="md">
      <div className={classes.modalBody}>
        {/* Type toggle */}
        <div className={classes.typeToggle}>
          <button
            type="button"
            className={classes.typeToggleBtn}
            data-active={addType === "mcp" || undefined}
            onClick={() => switchType("mcp")}
          >
            MCP Server
          </button>
          <button
            type="button"
            className={classes.typeToggleBtn}
            data-active={addType === "cli" || undefined}
            onClick={() => switchType("cli")}
          >
            CLI Source
          </button>
        </div>

        {error && <div className={classes.modalError}>{error}</div>}

        {/* MCP fields */}
        {addType === "mcp" && (
          <>
            <TextInput
              label="Name"
              placeholder="my-server"
              size="xs"
              variant="terminal"
              value={mcpName}
              onChange={(e) => setMcpName(e.currentTarget.value)}
            />
            <Select
              label="Transport"
              size="xs"
              data={[
                { value: "sse", label: "SSE (HTTP)" },
                { value: "stdio", label: "Stdio (subprocess)" },
              ]}
              value={mcpTransport}
              onChange={setMcpTransport}
              styles={inputStyles}
            />
            {mcpTransport === "sse" ? (
              <TextInput
                label="URL"
                placeholder="http://localhost:11235/mcp/sse"
                size="xs"
                variant="terminal"
                value={mcpUrl}
                onChange={(e) => setMcpUrl(e.currentTarget.value)}
              />
            ) : (
              <>
                <TextInput
                  label="Command"
                  placeholder="/usr/bin/my-mcp-server"
                  size="xs"
                  variant="terminal"
                  value={mcpCommand}
                  onChange={(e) => setMcpCommand(e.currentTarget.value)}
                />
                <TextInput
                  label="Arguments"
                  placeholder="--flag value (space-separated)"
                  size="xs"
                  variant="terminal"
                  value={mcpArgs}
                  onChange={(e) => setMcpArgs(e.currentTarget.value)}
                />
              </>
            )}
          </>
        )}

        {/* CLI fields */}
        {addType === "cli" && (
          <>
            <TextInput
              label="Name"
              placeholder="my-api"
              size="xs"
              variant="terminal"
              value={cliName}
              onChange={(e) => setCliName(e.currentTarget.value)}
            />
            <TextInput
              label="URL"
              placeholder="http://localhost:8080/mcp/sse"
              size="xs"
              variant="terminal"
              value={cliUrl}
              onChange={(e) => setCliUrl(e.currentTarget.value)}
            />
            <Select
              label="Transport"
              size="xs"
              data={[
                { value: "auto", label: "Auto" },
                { value: "sse", label: "SSE" },
                { value: "streamable", label: "Streamable HTTP" },
              ]}
              value={cliTransport}
              onChange={setCliTransport}
              styles={inputStyles}
            />
            <TextInput
              label="Auth Header (optional)"
              placeholder="Bearer <token>"
              size="xs"
              variant="terminal"
              value={cliAuthHeader}
              onChange={(e) => setCliAuthHeader(e.currentTarget.value)}
            />
          </>
        )}
      </div>
      <Modal.Footer>
        <Button variant="subtle" onClick={onClose}>Cancel</Button>
        <Button
          variant="filled"
          loading={adding}
          disabled={!canSubmit}
          onClick={handleSubmit}
        >
          {addType === "mcp" ? "Connect" : "Add"}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
