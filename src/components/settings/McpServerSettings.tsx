import { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { TextInput, Select } from "@mantine/core";
import {
  IconPlugOff,
  IconRefresh,
  IconChevronRight,
  IconX,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import classes from "./McpServerSettings.module.css";

interface McpServerInfo {
  name: string;
  connected: boolean;
  tools: Array<{ name: string; description?: string }>;
}

interface McpServerSettingsProps {
  addModalOpen: boolean;
  onCloseAddModal: () => void;
}

export function McpServerSettings({ addModalOpen, onCloseAddModal }: McpServerSettingsProps) {
  const [servers, setServers] = useState<McpServerInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const fetchServers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/mcp/servers");
      if (res.ok) setServers(await res.json());
    } catch (e) {
      console.debug("[McpServerSettings] failed to fetch servers:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchServers();
  }, [fetchServers]);

  const disconnectServer = (serverName: string) => {
    apiFetch(`/api/mcp/servers/${encodeURIComponent(serverName)}`, {
      method: "DELETE",
    })
      .then(() => fetchServers())
      .catch(() => {});
  };

  const testServer = async (serverName: string) => {
    try {
      const res = await apiFetch(
        `/api/mcp/servers/${encodeURIComponent(serverName)}/test`,
        { method: "POST" },
      );
      if (res.ok) await fetchServers();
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
                    {server.tools.length} tool{server.tools.length !== 1 ? "s" : ""}
                  </span>
                </div>
                <div className={classes.serverActions}>
                  <button
                    type="button"
                    className={classes.serverActionBtn}
                    onClick={() => testServer(server.name)}
                    title="Refresh tools"
                  >
                    <IconRefresh size={13} />
                  </button>
                  <button
                    type="button"
                    className={classes.serverActionBtn}
                    data-danger
                    onClick={() => disconnectServer(server.name)}
                    title="Disconnect"
                  >
                    <IconPlugOff size={13} />
                  </button>
                </div>
              </div>
              {expanded.has(server.name) && (
                <div className={classes.toolList}>
                  {server.tools.length === 0 ? (
                    <span className={classes.emptyTools}>No tools discovered</span>
                  ) : (
                    server.tools.map((tool) => (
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
            </div>
          ))}
        </div>
      ) : (
        !loading && <div className={classes.empty}>No MCP servers connected.</div>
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

  // Escape to close
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onClose]);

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

      const res = await apiFetch("/api/mcp/servers", {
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

  return createPortal(
    <div
      className={classes.modalOverlay}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={classes.modal}>
        <div className={classes.modalHeader}>
          <span className={classes.modalTitle}>Add MCP Server</span>
          <button
            type="button"
            className={classes.modalClose}
            onClick={onClose}
          >
            <IconX size={12} />
          </button>
        </div>
        <div className={classes.modalBody}>
          {error && <div className={classes.modalError}>{error}</div>}
          <TextInput
            label="Name"
            placeholder="my-server"
            size="xs"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            styles={{ input: { borderRadius: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: "12px" } }}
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
              value={url}
              onChange={(e) => setUrl(e.currentTarget.value)}
              styles={{ input: { borderRadius: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: "12px" } }}
            />
          ) : (
            <>
              <TextInput
                label="Command"
                placeholder="/usr/bin/my-mcp-server"
                size="xs"
                value={command}
                onChange={(e) => setCommand(e.currentTarget.value)}
                styles={{ input: { borderRadius: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: "12px" } }}
              />
              <TextInput
                label="Arguments"
                placeholder="--flag value (space-separated)"
                size="xs"
                value={args}
                onChange={(e) => setArgs(e.currentTarget.value)}
                styles={{ input: { borderRadius: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: "12px" } }}
              />
            </>
          )}
        </div>
        <div className={classes.modalActions}>
          <button
            type="button"
            className={classes.modalBtnCancel}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className={classes.modalBtnPrimary}
            disabled={!canSubmit || adding}
            onClick={handleSubmit}
          >
            {adding ? "Connecting..." : "Connect"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
