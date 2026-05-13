import {
  IconPlus,
  IconRefresh,
  IconServer,
  IconTrash,
} from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../../shared/ConfigSection.js";
import { TreeServiceRow } from "../../shared/TreeServiceRow.js";
import type { PulseStatus } from "../../shared/StatusPulse.js";
import type {
  EnvironmentHost,
  HostOs,
} from "../../../../hooks/infrastructure/useSshEnvironment.js";
import { OS_DISPLAY } from "../osDisplay.js";
import classes from "./sshSections.module.css";

interface SshHostsSectionProps {
  hosts: EnvironmentHost[];
  /** Tildified path of ~/.ssh/config — rendered as the section subtitle. */
  configPath: string | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  refreshing: boolean;
  onRefresh: () => void;
  onAdd: () => void;
  onRemoveCustom: (alias: string) => void;
}

function aggregateStatus(hosts: EnvironmentHost[]): PulseStatus {
  if (hosts.length === 0) return "unknown";
  const reachable = hosts.filter((h) => h.reachable).length;
  if (reachable === 0) return "offline";
  if (reachable === hosts.length) return "connected";
  // Mixed — render as "active" green glow so the user sees partial-success
  // without dropping to gray. The unreachable hosts surface their own red
  // dot inline on the row.
  return "active";
}

export function SshHostsSection({
  hosts,
  configPath,
  collapsed,
  onToggleCollapse,
  refreshing,
  onRefresh,
  onAdd,
  onRemoveCustom,
}: SshHostsSectionProps) {
  const status = aggregateStatus(hosts);

  return (
    <ConfigSection
      icon={<IconServer size={12} />}
      title="SSH Hosts"
      subtitle={configPath ?? "~/.ssh/config"}
      status={status}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      headerActions={
        <>
          <button
            type="button"
            className={classes.iconBtn}
            onClick={onRefresh}
            aria-label="Re-read ~/.ssh/config"
            title="Re-read ~/.ssh/config"
          >
            <IconRefresh
              size={12}
              className={refreshing ? classes.spin : undefined}
            />
          </button>
          <button
            type="button"
            className={classes.iconBtn}
            onClick={onAdd}
            aria-label="Add server"
            title="Add server"
          >
            <IconPlus size={12} />
          </button>
        </>
      }
    >
      {hosts.length === 0 ? (
        <div className={classes.empty}>
          No hosts in {configPath ?? "~/.ssh/config"}
        </div>
      ) : (
        <div className={configSectionClasses.serviceList}>
          {hosts.map((h) => {
            const osKey: HostOs = (h.os ?? "unknown") as HostOs;
            const os = OS_DISPLAY[osKey] ?? OS_DISPLAY.unknown;
            const OsIcon = os.Icon;
            // Address + ProxyJump are still meaningful in the collapsed view;
            // the OS chip went away with this refactor (OS is now communicated
            // entirely via the row's brand icon) and the unreachable chip
            // moved to a `data-unreachable` opacity fade on the wrapper.
            const chips: Array<{
              key: string;
              text: string;
              title?: string;
              tone?: "yellow";
            }> = [
              {
                key: "addr",
                text: `${h.hostname}:${h.port}`,
                title: `${h.user}@${h.hostname}:${h.port}`,
              },
            ];
            if (h.proxyJump) {
              chips.push({
                key: "jump",
                text: `via ${h.proxyJump}`,
                tone: "yellow",
                title: "ProxyJump",
              });
            }

            // Hover title rolls up the OS label + banner so the icon alone
            // stays the visual identifier without losing diagnostic info.
            const osTitle = h.banner ? `${os.label} — ${h.banner}` : os.label;

            return (
              <div
                key={`${h.host}-${h.hostname}`}
                className={`${configSectionClasses.treeRow} ${classes.hostRow}`}
                data-unreachable={!h.reachable || undefined}
              >
                <TreeServiceRow
                  icon={
                    <span className={classes.osIcon} title={osTitle}>
                      <OsIcon size={12} />
                    </span>
                  }
                  label={h.host}
                  metaChips={chips}
                  trailingActions={
                    h.custom ? (
                      <button
                        type="button"
                        className={`${classes.rowAction} ${classes.rowActionDanger}`}
                        onClick={() => onRemoveCustom(h.host)}
                        title="Remove custom host"
                        aria-label={`Remove ${h.host}`}
                      >
                        <IconTrash size={12} />
                      </button>
                    ) : undefined
                  }
                >
                  <dl className={classes.detailGrid}>
                    <dt>User</dt>
                    <dd>{h.user}</dd>
                    <dt>Hostname</dt>
                    <dd>{h.hostname}</dd>
                    <dt>Port</dt>
                    <dd>{h.port}</dd>
                    {h.proxyJump && (
                      <>
                        <dt>ProxyJump</dt>
                        <dd>{h.proxyJump}</dd>
                      </>
                    )}
                    {h.banner && (
                      <>
                        <dt>Banner</dt>
                        <dd className={classes.detailBanner}>{h.banner}</dd>
                      </>
                    )}
                    {h.custom && (
                      <>
                        <dt>Source</dt>
                        <dd className={classes.detailDim}>
                          Session-only (not persisted to ~/.ssh/config)
                        </dd>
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
