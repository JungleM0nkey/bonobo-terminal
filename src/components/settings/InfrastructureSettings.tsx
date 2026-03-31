import { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { TextInput } from "@mantine/core";
import { IconPlugOff, IconX } from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import classes from "./InfrastructureSettings.module.css";

interface EnvironmentHost {
  host: string;
  hostname: string;
  port: number;
  user: string;
  proxyJump: string | null;
  reachable: boolean;
  custom?: boolean;
}

interface SshConnection {
  id: string;
  host: string;
  hostname: string;
  port: number;
  username: string;
  state: string;
  connectedAt: string | null;
  hasJumpHost?: boolean;
}

interface InfrastructureSettingsProps {
  addModalOpen: boolean;
  onCloseAddModal: () => void;
}

export function InfrastructureSettings({ addModalOpen, onCloseAddModal }: InfrastructureSettingsProps) {
  const [hosts, setHosts] = useState<EnvironmentHost[]>([]);
  const [customHosts, setCustomHosts] = useState<EnvironmentHost[]>([]);
  const [connections, setConnections] = useState<SshConnection[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [envRes, connRes] = await Promise.all([
        apiFetch("/api/ssh/environment"),
        apiFetch("/api/ssh/connections"),
      ]);
      if (envRes.ok) setHosts(await envRes.json());
      if (connRes.ok) setConnections(await connRes.json());
    } catch (e) {
      console.debug("[InfrastructureSettings] failed to fetch:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const disconnectSsh = (id: string) => {
    apiFetch(`/api/ssh/connections/${encodeURIComponent(id)}`, {
      method: "DELETE",
    })
      .then(() => fetchData())
      .catch(() => {});
  };

  const handleAddHost = (host: EnvironmentHost) => {
    setCustomHosts((prev) => [...prev, { ...host, custom: true }]);
  };

  const allHosts = [...hosts, ...customHosts];

  return (
    <>
      {/* Loading bar */}
      {loading && (
        <div className={classes.loadingBar}>
          <div className={classes.loadingFill} />
        </div>
      )}

      {/* Active connections */}
      {connections.length > 0 && (
        <div className={classes.hostList}>
          {connections.map((conn) => (
            <div key={conn.id} className={classes.connectionCard}>
              <div className={classes.connectionInfo}>
                <span className={classes.connectionName}>
                  {conn.username}@{conn.host}
                </span>
                <span className={classes.connectionDetail}>
                  {conn.hostname}:{conn.port} — {conn.state}
                  {conn.hasJumpHost && " (via jump host)"}
                </span>
              </div>
              <button
                type="button"
                className={classes.disconnectBtn}
                onClick={() => disconnectSsh(conn.id)}
                title="Disconnect"
              >
                <IconPlugOff size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* All hosts (SSH config + custom) */}
      {!loading && allHosts.length > 0 && (
        <div className={classes.hostList}>
          {allHosts.map((h) => (
            <div key={`${h.host}-${h.hostname}`} className={classes.hostCard}>
              <span
                className={classes.statusDot}
                data-reachable={String(h.reachable)}
                title={h.reachable ? "Reachable" : "Unreachable"}
              />
              <span className={classes.hostInfo}>
                <span className={classes.hostName}>{h.host}</span>
                <span className={classes.hostMeta}>
                  <span className={classes.hostDetail}>
                    {h.user}@{h.hostname}
                  </span>
                  {h.proxyJump && (
                    <span className={classes.hostJump}>via {h.proxyJump}</span>
                  )}
                </span>
              </span>
              <span className={classes.portBadge}>:{h.port}</span>
            </div>
          ))}
        </div>
      )}

      {!loading && allHosts.length === 0 && (
        <div className={classes.empty}>No hosts in ~/.ssh/config</div>
      )}

      {addModalOpen && (
        <AddHostModal
          onClose={onCloseAddModal}
          onAdded={(host) => {
            handleAddHost(host);
            onCloseAddModal();
          }}
        />
      )}
    </>
  );
}

/* -- Add Host Modal -------------------------------------------------- */

function AddHostModal({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (host: EnvironmentHost) => void;
}) {
  const [alias, setAlias] = useState("");
  const [hostname, setHostname] = useState("");
  const [port, setPort] = useState("22");
  const [user, setUser] = useState(
    typeof window !== "undefined" ? "root" : "root",
  );
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const canSubmit = alias && hostname;

  const handleSubmit = async () => {
    setChecking(true);
    setError(null);
    try {
      const portNum = parseInt(port, 10) || 22;
      const res = await apiFetch("/api/ssh/environment/probe", {
        method: "POST",
        body: JSON.stringify({ hostname, port: portNum }),
      });
      const data = await res.json();
      onAdded({
        host: alias,
        hostname,
        port: portNum,
        user,
        proxyJump: null,
        reachable: data.reachable ?? false,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Probe failed");
    } finally {
      setChecking(false);
    }
  };

  const inputStyles = {
    input: {
      borderRadius: 0,
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: "12px",
    },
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
          <span className={classes.modalTitle}>Add Server</span>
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
            label="Alias"
            placeholder="my-server"
            size="xs"
            value={alias}
            onChange={(e) => setAlias(e.currentTarget.value)}
            styles={inputStyles}
          />
          <TextInput
            label="Hostname / IP"
            placeholder="192.168.1.100"
            size="xs"
            value={hostname}
            onChange={(e) => setHostname(e.currentTarget.value)}
            styles={inputStyles}
          />
          <TextInput
            label="Port"
            placeholder="22"
            size="xs"
            value={port}
            onChange={(e) => setPort(e.currentTarget.value)}
            styles={inputStyles}
          />
          <TextInput
            label="User"
            placeholder="root"
            size="xs"
            value={user}
            onChange={(e) => setUser(e.currentTarget.value)}
            styles={inputStyles}
          />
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
            disabled={!canSubmit || checking}
            onClick={handleSubmit}
          >
            {checking ? "Checking..." : "Add"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
