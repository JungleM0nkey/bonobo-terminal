import { IconPlugConnected, IconPlugOff } from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../../shared/ConfigSection.js";
import { TreeServiceRow } from "../../shared/TreeServiceRow.js";
import type { PulseStatus } from "../../shared/StatusPulse.js";
import type { SshConnection } from "../../../../hooks/infrastructure/useSshEnvironment.js";
import { useEffect, useReducer } from "react";
import classes from "./sshSections.module.css";

interface ActiveConnectionsSectionProps {
  connections: SshConnection[];
  collapsed: boolean;
  onToggleCollapse: () => void;
  onDisconnect: (id: string) => void;
}

function aggregateStatus(connections: SshConnection[]): PulseStatus {
  // Empty list is the loading/ready-and-empty state — match
  // SshHostsSection's "unknown" contract so all three sections share the
  // same pulse vocabulary while data is loading or absent.
  if (connections.length === 0) return "unknown";
  if (connections.some((c) => c.state === "connected")) return "active";
  if (connections.some((c) => c.state === "connecting")) return "unknown";
  return "error";
}

/** Brief human-friendly duration since `connectedAt`. */
function uptime(connectedAt: string | null): string | null {
  if (!connectedAt) return null;
  const ms = Date.now() - new Date(connectedAt).getTime();
  if (Number.isNaN(ms) || ms < 0) return null;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function ActiveConnectionsSection({
  connections,
  collapsed,
  onToggleCollapse,
  onDisconnect,
}: ActiveConnectionsSectionProps) {
  // Tick every 10s while the section is mounted so `uptime()` advances in
  // the visible chips instead of freezing at the value computed during the
  // first render.
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (connections.length === 0) return;
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, [connections.length]);

  return (
    <ConfigSection
      icon={<IconPlugConnected size={12} />}
      title="Active Connections"
      subtitle={connections.length === 0 ? "No live sessions" : undefined}
      status={aggregateStatus(connections)}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
    >
      {connections.length === 0 ? (
        <div className={classes.empty}>
          Connect via the <code>ssh_connect</code> tool to see active sessions.
        </div>
      ) : (
        <div className={configSectionClasses.serviceList}>
          {connections.map((conn) => {
            const since = uptime(conn.connectedAt);
            const chips: Array<{
              key: string;
              text: string;
              title?: string;
              tone?: "yellow" | "red" | "dimmed";
            }> = [
              {
                key: "addr",
                text: `${conn.hostname}:${conn.port}`,
                title: `${conn.username}@${conn.hostname}:${conn.port}`,
              },
            ];
            // Healthy "connected" state is already conveyed by the section's
            // green pulse + the row's presence. Only surface a pill when the
            // session is still transitioning or has failed so the operator
            // sees a non-default state at a glance.
            if (conn.state !== "connected") {
              chips.unshift({
                key: "state",
                text: conn.state,
                tone: conn.state === "connecting" ? "yellow" : "red",
              });
            }
            if (conn.hasJumpHost) {
              chips.push({ key: "jump", text: "via jump", tone: "dimmed" });
            }
            if (since) {
              chips.push({ key: "since", text: since, title: "Uptime" });
            }

            return (
              <div key={conn.id} className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconPlugConnected size={12} />}
                  label={`${conn.username}@${conn.host}`}
                  metaChips={chips}
                  trailingActions={
                    <button
                      type="button"
                      className={`${classes.rowAction} ${classes.rowActionDanger}`}
                      onClick={() => onDisconnect(conn.id)}
                      title="Disconnect"
                      aria-label={`Disconnect ${conn.username}@${conn.host}`}
                    >
                      <IconPlugOff size={12} />
                    </button>
                  }
                >
                  <dl className={classes.detailGrid}>
                    <dt>Connection ID</dt>
                    <dd>{conn.id}</dd>
                    <dt>User</dt>
                    <dd>{conn.username}</dd>
                    <dt>Host alias</dt>
                    <dd>{conn.host}</dd>
                    <dt>Endpoint</dt>
                    <dd>{conn.hostname}:{conn.port}</dd>
                    <dt>State</dt>
                    <dd>{conn.state}</dd>
                    {conn.connectedAt && (
                      <>
                        <dt>Connected</dt>
                        <dd>{new Date(conn.connectedAt).toLocaleString()}</dd>
                      </>
                    )}
                    {conn.hasJumpHost && (
                      <>
                        <dt>Routing</dt>
                        <dd>Via jump host</dd>
                      </>
                    )}
                  </dl>
                </TreeServiceRow>
              </div>
            );
          })}
        </div>
      )}
    </ConfigSection>
  );
}
