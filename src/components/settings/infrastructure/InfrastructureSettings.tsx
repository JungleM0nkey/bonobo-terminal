import { useState } from "react";
import { Button, Modal, Tabs, TextInput } from "@bonobo/ui";
import { IconNetwork, IconTerminal2 } from "@tabler/icons-react";
import { apiFetch } from "../../../services/api.js";
import {
  useSshEnvironment,
  type EnvironmentHost,
  type HostOs,
} from "../../../hooks/infrastructure/useSshEnvironment.js";
import { useHostNetwork } from "../../../hooks/infrastructure/useHostNetwork.js";
import { useTlsStatus } from "../../../hooks/infrastructure/useTlsStatus.js";
import { HostNetworkSection } from "./sections/HostNetworkSection.js";
import { TlsCertSection } from "./sections/TlsCertSection.js";
import { SshHostsSection } from "./sections/SshHostsSection.js";
import { ActiveConnectionsSection } from "./sections/ActiveConnectionsSection.js";
import { SshTunnelsSection } from "./sections/SshTunnelsSection.js";
import classes from "./InfrastructureSettings.module.css";

function tildeify(path: string): string {
  // Frontend has no reliable `process.env.HOME`; do a best-effort match for
  // a leading `/home/<name>/`, `/Users/<name>/`, or `/root/` segment so the
  // path reads as `~/.ssh/config` rather than the absolute form.
  return path
    .replace(/^\/(home|Users)\/[^/]+\//, "~/")
    .replace(/^\/root\//, "~/");
}

/**
 * Network tab body. Composes three tree sections (SSH Hosts, Active
 * Connections, SSH Tunnels) on top of the shared `<ConfigSection>` shell.
 * State + side-effects live in `useSshEnvironment` so this component stays
 * a pure layout orchestrator.
 */
type NetworkSubTab = "host" | "ssh";

export function InfrastructureSettings() {
  const ssh = useSshEnvironment();
  const hostNet = useHostNetwork();
  const tls = useTlsStatus();
  const [subTab, setSubTab] = useState<NetworkSubTab>("host");
  const [hostNetCollapsed, setHostNetCollapsed] = useState(false);
  const [tlsCollapsed, setTlsCollapsed] = useState(false);
  const [hostsCollapsed, setHostsCollapsed] = useState(false);
  const [connsCollapsed, setConnsCollapsed] = useState(false);
  const [tunnelsCollapsed, setTunnelsCollapsed] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const subheaderPath = ssh.configPath ? tildeify(ssh.configPath) : "~/.ssh/config";

  return (
    <div className={classes.root}>
      <Tabs
        value={subTab}
        onChange={(v) => { if (v === "host" || v === "ssh") setSubTab(v); }}
        variant="subtle"
        className={classes.tabs}
      >
        <Tabs.List>
          <Tabs.Tab value="host" leftSection={<IconNetwork size={12} />}>
            Host
          </Tabs.Tab>
          <Tabs.Tab value="ssh" leftSection={<IconTerminal2 size={12} />}>
            SSH
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="host" className={classes.tabPanel}>
          <HostNetworkSection
            data={hostNet.data}
            loading={hostNet.loading}
            error={hostNet.error}
            refreshing={hostNet.refreshing}
            collapsed={hostNetCollapsed}
            onToggleCollapse={() => setHostNetCollapsed((v) => !v)}
            onRefresh={() => { void hostNet.refresh(); }}
          />

          <TlsCertSection
            data={tls.data}
            loading={tls.loading}
            error={tls.error}
            refreshing={tls.refreshing}
            busy={tls.busy}
            collapsed={tlsCollapsed}
            onToggleCollapse={() => setTlsCollapsed((v) => !v)}
            onRefresh={() => { void tls.refresh(); }}
            onProvision={tls.provision}
          />
        </Tabs.Panel>

        <Tabs.Panel value="ssh" className={classes.tabPanel}>
          <SshHostsSection
            hosts={ssh.hosts}
            configPath={subheaderPath}
            collapsed={hostsCollapsed}
            onToggleCollapse={() => setHostsCollapsed((v) => !v)}
            refreshing={ssh.refreshing}
            onRefresh={() => { void ssh.refresh(); }}
            onAdd={() => setAddModalOpen(true)}
            onRemoveCustom={ssh.removeCustomHost}
          />

          <ActiveConnectionsSection
            connections={ssh.connections}
            collapsed={connsCollapsed}
            onToggleCollapse={() => setConnsCollapsed((v) => !v)}
            onDisconnect={(id) => { void ssh.disconnect(id); }}
          />

          <SshTunnelsSection
            tunnels={ssh.tunnels}
            collapsed={tunnelsCollapsed}
            onToggleCollapse={() => setTunnelsCollapsed((v) => !v)}
            onClose={(id) => { void ssh.closeTunnel(id); }}
          />
        </Tabs.Panel>
      </Tabs>

      {addModalOpen && (
        <AddHostModal
          onClose={() => setAddModalOpen(false)}
          onAdded={(host) => {
            ssh.addCustomHost(host);
            setAddModalOpen(false);
          }}
        />
      )}
    </div>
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
  const [user, setUser] = useState("root");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = alias.trim().length > 0 && hostname.trim().length > 0;

  const handleSubmit = async () => {
    setChecking(true);
    setError(null);
    try {
      const parsedPort = Number.parseInt(port, 10);
      const portNum = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 22;
      const res = await apiFetch("/api/ssh/environment/probe", {
        method: "POST",
        body: JSON.stringify({ hostname, port: portNum }),
      });
      // apiFetch never throws on non-2xx — surface server errors explicitly
      // so a 4xx/5xx doesn't fall through and add a bogus host.
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `Probe failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as {
        reachable: boolean;
        os?: HostOs;
        banner?: string | null;
      };
      onAdded({
        host: alias.trim(),
        hostname: hostname.trim(),
        port: portNum,
        user: user.trim() || "root",
        proxyJump: null,
        reachable: data.reachable ?? false,
        os: data.os ?? "unknown",
        banner: data.banner ?? null,
        custom: true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Probe failed");
    } finally {
      setChecking(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title="Add Server" size="md">
      <div className={classes.modalBody}>
        {error && <div className={classes.modalError}>{error}</div>}
        <TextInput
          label="Alias"
          placeholder="my-server"
          size="xs"
          variant="terminal"
          value={alias}
          onChange={(e) => setAlias(e.currentTarget.value)}
        />
        <TextInput
          label="Hostname / IP"
          placeholder="192.168.1.100"
          size="xs"
          variant="terminal"
          value={hostname}
          onChange={(e) => setHostname(e.currentTarget.value)}
        />
        <TextInput
          label="Port"
          placeholder="22"
          size="xs"
          variant="terminal"
          value={port}
          onChange={(e) => setPort(e.currentTarget.value)}
        />
        <TextInput
          label="User"
          placeholder="root"
          size="xs"
          variant="terminal"
          value={user}
          onChange={(e) => setUser(e.currentTarget.value)}
        />
      </div>
      <Modal.Footer>
        <Button variant="subtle" onClick={onClose}>Cancel</Button>
        <Button
          variant="filled"
          loading={checking}
          disabled={!canSubmit}
          onClick={handleSubmit}
        >
          Add
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
