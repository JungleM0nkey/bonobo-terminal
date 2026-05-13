import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../services/api.js";

export type HostOs =
  | "ubuntu"
  | "debian"
  | "redhat"
  | "nixos"
  | "archlinux"
  | "macos"
  | "windows"
  | "freebsd"
  | "openbsd"
  | "netbsd"
  | "synology"
  | "routeros"
  | "cisco"
  | "linux"
  | "unknown";

export interface EnvironmentHost {
  host: string;
  hostname: string;
  port: number;
  user: string;
  proxyJump?: string | null;
  reachable: boolean;
  os?: HostOs;
  banner?: string | null;
  /** True for hosts added via the Add Server modal — these live only in
   *  memory for this session (not persisted to ~/.ssh/config). */
  custom?: boolean;
}

export interface SshConnection {
  id: string;
  host: string;
  hostname: string;
  port: number;
  username: string;
  state: string;
  connectedAt: string | null;
  hasJumpHost?: boolean;
}

export interface SshTunnel {
  id: string;
  connectionId: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  activeStreams: number;
}

interface EnvironmentResponse {
  configPath: string;
  hosts: EnvironmentHost[];
}

export interface UseSshEnvironmentReturn {
  /** SSH config-derived hosts merged with session-only custom hosts. */
  hosts: EnvironmentHost[];
  /** Path of ~/.ssh/config the backend loaded (for display in the header). */
  configPath: string | null;
  connections: SshConnection[];
  tunnels: SshTunnel[];
  loading: boolean;
  refreshing: boolean;
  /** Bust the SSH config cache + re-fetch everything. */
  refresh: () => Promise<void>;
  /** Append a probe-validated host to the in-memory custom list. */
  addCustomHost: (host: EnvironmentHost) => void;
  /** Remove a custom host by alias (only affects custom hosts). */
  removeCustomHost: (alias: string) => void;
  /** Close an active SSH session. */
  disconnect: (id: string) => Promise<void>;
  /** Close an active SSH tunnel. */
  closeTunnel: (id: string) => Promise<void>;
}

/**
 * Single source of truth for the Network tab. Fetches hosts + connections +
 * tunnels in parallel; exposes refresh and per-row actions. Custom hosts
 * (added via the Add Server modal) live only in this hook's local state —
 * they're not persisted backend-side.
 */
export function useSshEnvironment(): UseSshEnvironmentReturn {
  const [hosts, setHosts] = useState<EnvironmentHost[]>([]);
  const [customHosts, setCustomHosts] = useState<EnvironmentHost[]>([]);
  const [configPath, setConfigPath] = useState<string | null>(null);
  const [connections, setConnections] = useState<SshConnection[]>([]);
  const [tunnels, setTunnels] = useState<SshTunnel[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchAll = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    try {
      const envUrl = forceRefresh
        ? "/api/ssh/environment?refresh=true"
        : "/api/ssh/environment";
      const [envRes, connRes, tunRes] = await Promise.all([
        apiFetch(envUrl),
        apiFetch("/api/ssh/connections"),
        apiFetch("/api/ssh/tunnels"),
      ]);

      if (envRes.ok) {
        // Parse defensively at the wire boundary. The route schema changed
        // from `EnvironmentHost[]` (bare array) to `{configPath, hosts}` —
        // tolerate both during mid-session backend reloads.
        const raw = (await envRes.json()) as unknown;
        if (Array.isArray(raw)) {
          setHosts(raw as EnvironmentHost[]);
          setConfigPath(null);
        } else if (raw && typeof raw === "object") {
          const data = raw as Partial<EnvironmentResponse>;
          setHosts(Array.isArray(data.hosts) ? data.hosts : []);
          setConfigPath(
            typeof data.configPath === "string" ? data.configPath : null,
          );
        } else {
          setHosts([]);
          setConfigPath(null);
        }
      }

      if (connRes.ok) {
        setConnections((await connRes.json()) as SshConnection[]);
      }

      if (tunRes.ok) {
        setTunnels((await tunRes.json()) as SshTunnel[]);
      }
    } catch (e) {
      console.debug("[useSshEnvironment] fetch failed:", e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const refresh = useCallback(() => fetchAll(true), [fetchAll]);

  const addCustomHost = useCallback((host: EnvironmentHost) => {
    setCustomHosts((prev) => [...prev, { ...host, custom: true }]);
  }, []);

  const removeCustomHost = useCallback((alias: string) => {
    setCustomHosts((prev) => prev.filter((h) => h.host !== alias));
  }, []);

  const disconnect = useCallback(
    async (id: string) => {
      try {
        await apiFetch(`/api/ssh/connections/${encodeURIComponent(id)}`, {
          method: "DELETE",
        });
        await fetchAll();
      } catch (e) {
        console.debug("[useSshEnvironment] disconnect failed:", e);
      }
    },
    [fetchAll],
  );

  const closeTunnel = useCallback(
    async (id: string) => {
      try {
        await apiFetch(`/api/ssh/tunnels/${encodeURIComponent(id)}`, {
          method: "DELETE",
        });
        await fetchAll();
      } catch (e) {
        console.debug("[useSshEnvironment] closeTunnel failed:", e);
      }
    },
    [fetchAll],
  );

  return {
    hosts: [...hosts, ...customHosts],
    configPath,
    connections,
    tunnels,
    loading,
    refreshing,
    refresh,
    addCustomHost,
    removeCustomHost,
    disconnect,
    closeTunnel,
  };
}
