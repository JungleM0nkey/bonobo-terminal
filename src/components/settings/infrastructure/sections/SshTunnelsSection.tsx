import { IconArrowsRightLeft, IconX } from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../../shared/ConfigSection.js";
import { TreeServiceRow } from "../../shared/TreeServiceRow.js";
import type { PulseStatus } from "../../shared/StatusPulse.js";
import type { SshTunnel } from "../../../../hooks/infrastructure/useSshEnvironment.js";
import classes from "./sshSections.module.css";

interface SshTunnelsSectionProps {
  tunnels: SshTunnel[];
  collapsed: boolean;
  onToggleCollapse: () => void;
  onClose: (id: string) => void;
}

function aggregateStatus(tunnels: SshTunnel[]): PulseStatus {
  // Empty list is the loading/ready-and-empty state — match other sections'
  // "unknown" contract for consistency.
  if (tunnels.length === 0) return "unknown";
  if (tunnels.some((t) => t.activeStreams > 0)) return "active";
  return "connected";
}

export function SshTunnelsSection({
  tunnels,
  collapsed,
  onToggleCollapse,
  onClose,
}: SshTunnelsSectionProps) {
  return (
    <ConfigSection
      icon={<IconArrowsRightLeft size={12} />}
      title="SSH Tunnels"
      subtitle={tunnels.length === 0 ? "No open port forwards" : undefined}
      status={aggregateStatus(tunnels)}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
    >
      {tunnels.length === 0 ? (
        <div className={classes.empty}>
          Open tunnels via the <code>ssh_tunnel</code> tool.
        </div>
      ) : (
        <div className={configSectionClasses.serviceList}>
          {tunnels.map((tunnel) => {
            const chips: Array<{
              key: string;
              text: string;
              title?: string;
              tone?: "green" | "dimmed";
            }> = [
              {
                key: "active",
                text: tunnel.activeStreams === 1
                  ? "1 stream"
                  : `${tunnel.activeStreams} streams`,
                tone: tunnel.activeStreams > 0 ? "green" : "dimmed",
                title: "Active proxied socket pairs",
              },
            ];

            return (
              <div key={tunnel.id} className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconArrowsRightLeft size={12} />}
                  label={`:${tunnel.localPort} → ${tunnel.remoteHost}:${tunnel.remotePort}`}
                  metaChips={chips}
                  trailingActions={
                    <button
                      type="button"
                      className={`${classes.rowAction} ${classes.rowActionDanger}`}
                      onClick={() => onClose(tunnel.id)}
                      title="Close tunnel"
                      aria-label={`Close tunnel :${tunnel.localPort}`}
                    >
                      <IconX size={12} />
                    </button>
                  }
                >
                  <dl className={classes.detailGrid}>
                    <dt>Tunnel ID</dt>
                    <dd>{tunnel.id}</dd>
                    <dt>Connection</dt>
                    <dd>{tunnel.connectionId}</dd>
                    <dt>Local</dt>
                    <dd>127.0.0.1:{tunnel.localPort}</dd>
                    <dt>Remote</dt>
                    <dd>{tunnel.remoteHost}:{tunnel.remotePort}</dd>
                    <dt>Active streams</dt>
                    <dd>{tunnel.activeStreams}</dd>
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
