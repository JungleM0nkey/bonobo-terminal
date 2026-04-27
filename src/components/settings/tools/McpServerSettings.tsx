import { useState, useEffect, useCallback } from "react";
import { Button, Modal, Select, TextInput } from "@bonobo/ui";
import {
  IconPlugOff,
  IconPlugConnected,
  IconRefresh,
  IconChevronRight,
  IconTrash,
} from "@tabler/icons-react";
import { apiFetch } from "../../../services/api";
import type { McpServerConfigEntry } from "../../../types/api";
import classes from "./McpServerSettings.module.css";

interface McpServerSettingsProps {
  addModalOpen: boolean;
  onCloseAddModal: () => void;
}

export function McpServerSettings({ addModalOpen, onCloseAddModal }: McpServerSettingsProps) {
  const [servers, setServers] = useState<McpServerConfigEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set([]));
  const [toggling, setToggling] = useState<Set<string>>(new Set([]));
  const [removing, setRemoving] = useState<Set<string>>(new Set([]));

  const fetchServers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/mcp/config");
      if (res.ok) {
        const data: McpServerConfigEntry[] = await res.json();
        setServers(data);
      }
    } catch (e) {
      console.debug("[McpServerSettings] failed to fetch servers:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchServers();
  }, [fetchServers]);

  const toggleEnabled = async (server: McpServerConfigEntry) => {
    setToggling((prev) => new Set(prev).add(server.name));
    try {
      const res = await apiFetch(
        `/api/mcp/config/${encodeURIComponent(server.name)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ enabled: !server.enabled }),
        },
      );
      if (res.ok) await fetchServers();
    } catch (e) {
      console.debug("[McpServerSettings] toggle failed:", e);
    } finally {
      setToggling((prev) => {
        const next = new Set(prev);
        next.delete(server.name);
        return next;
      });
    }
  };

  const removeOverride = async (serverName: string) => {
    setRemoving((prev) => new Set(prev).add(serverName));
    try {
      await apiFetch(`/api/mcp/config/${encodeURIComponent(serverName)}`, {
        method: "DELETE",
      });
      await fetchServers();
    } catch (e) {
      console.debug("[McpServerSettings] remove failed:", e);
    } finally {
      setRemoving((prev) => {
        const next = new Set(prev);
        next.delete(serverName);
        return next;
      });
    }
  };

  const testServer = async (serverName: string) => {
    try {
      await apiFetch(
        `/api/mcp/servers/${encodeURIComponent(serverName)}/test`,
        { method: "POST" },
      );
    } catch (e) {
      console.debug("[McpServerSettings] test failed:", e);
    }
  };

  const toggleExpanded = (serverName: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(serverName)) next.delete(serverName);
      else next.add(serverName);
      return next;
    });
  };

  return (
    <>
      {servers.length > 0 ? (
        <div className={classes.serverList}>
          {servers.map((server) => (
            <div key={server.name} className={classes.serverCard}>
              <div className={classes.serverHeader}>
                <div
                  className={classes.serverInfo}
                  onClick={() => toggleExpanded(server.name)}
                >
                  <span
                    className={classes.serverChevron}
                    data-open={expanded.has(server.name) || undefined}
                  >
                    <IconChevronRight size={11} />
                  </span>
                  <span className={classes.serverName}>{server.name}</span>
                  <span className={classes.serverToolCount}>
                    {server.transport}
                  </span>
                  {server.connected && (
                    <span className={classes.badge} data-type="connected">
                      live
                    </span>
                  )}
                  {!server.enabled && (
                    <span className={classes.badge} data-type="disabled">
                      off
                    </span>
                  )}
                  {server._source !== "builtin" && (
                    <span className={classes.badge} data-type="custom">
                      custom
                    </span>
                  )}
                </div>
                <div className={classes.serverActions}>
                  <button
                    type="button"
                    className={classes.serverActionBtn}
                    onClick={() => toggleEnabled(server)}
                    title={server.enabled ? "Disable server" : "Enable server"}
                    disabled={toggling.has(server.name)}
                  >
                    {server.enabled ? (
                      <IconPlugConnected size={13} />
                    ) : (
                      <IconPlugOff size={13} />
                    )}
                  </button>
                  <button
                    type="button"
                    className={classes.serverActionBtn}
                    onClick={() => testServer(server.name)}
                    title="Test connection"
                  >
                    <IconRefresh size={13} />
                  </button>
                  {!server._readonly && (
                    <button
                      type="button"
                      className={classes.serverActionBtn}
                      data-danger
                      onClick={() => removeOverride(server.name)}
                      title="Remove override (restore default)"
                      disabled={removing.has(server.name)}
                    >
                      <IconTrash size={13} />
                    </button>
                  )}
                </div>
              </div>
              {expanded.has(server.name) && (
                <div className={classes.toolList}>
                  <div className={classes.configRow}>
                    <span className={classes.configLabel}>url</span>
                    <span className={classes.configValue}>
                      {server.url ?? "—"}
                    </span>
                  </div>
                  {server.command && (
                    <div className={classes.configRow}>
                      <span className={classes.configLabel}>command</span>
                      <span className={classes.configValue}>
                        {server.command}{server.args ? ` ${server.args.join(" ")}` : ""}
                      </span>
                    </div>
                  )}
                  <div className={classes.configRow}>
                    <span className={classes.configLabel}>autoReconnect</span>
                    <span className={classes.configValue}>
                      {server.autoReconnect ? "yes" : "no"}
                    </span>
                  </div>
                  <div className={classes.configRow}>
                    <span className={classes.configLabel}>maxReconnectAttempts</span>
                    <span className={classes.configValue}>
                      {server.maxReconnectAttempts}
                    </span>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        !loading && <div className={classes.empty}>No MCP servers configured.</div>
      )}

      {addModalOpen && (
        <AddServerModal
          onClose={onCloseAddModal}
          onAdded={() => {
            onCloseAddModal();
            fetchServers();
          }}
        />
      )}
    </>
  );
}

/* ── Add Server Modal ────────────────────────────────────────── */

function AddServerModal({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: () => void;
}) {
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<string | null>("sse");
  const [url, setUrl] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = name && (transport === "sse" ? !!url : !!command);

  const handleSubmit = async () => {
    setAdding(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { name, transport };
      if (transport === "sse") {
        body.url = url;
      } else {
        body.command = command;
        if (args.trim()) body.args = args.split(/\s+/).filter(Boolean);
      }

      const res = await apiFetch("/api/mcp/config", {
        method: "POST",
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || `Failed (${res.status})`);
        return;
      }

      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed");
    } finally {
      setAdding(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title="Add MCP Server" size="md">
      <div className={classes.modalBody}>
        {error && <div className={classes.modalError}>{error}</div>}
        <TextInput
          label="Name"
          placeholder="my-server"
          size="xs"
          variant="terminal"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <Select
          label="Transport"
          size="xs"
          data={[
            { value: "sse", label: "SSE (HTTP)" },
            { value: "stdio", label: "Stdio (subprocess)" },
          ]}
          value={transport}
          onChange={setTransport}
          styles={{ input: { borderRadius: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: "12px" } }}
        />
        {transport === "sse" ? (
          <TextInput
            label="URL"
            placeholder="http://localhost:11235/mcp/sse"
            size="xs"
            variant="terminal"
            value={url}
            onChange={(e) => setUrl(e.currentTarget.value)}
          />
        ) : (
          <>
            <TextInput
              label="Command"
              placeholder="/usr/bin/my-mcp-server"
              size="xs"
              variant="terminal"
              value={command}
              onChange={(e) => setCommand(e.currentTarget.value)}
            />
            <TextInput
              label="Arguments"
              placeholder="--flag value (space-separated)"
              size="xs"
              variant="terminal"
              value={args}
              onChange={(e) => setArgs(e.currentTarget.value)}
            />
          </>
        )}
      </div>
      <Modal.Footer>
        <Button variant="subtle" onClick={onClose}>Cancel</Button>
        <Button variant="filled" loading={adding} disabled={!canSubmit} onClick={handleSubmit}>
          Save &amp; Connect
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
