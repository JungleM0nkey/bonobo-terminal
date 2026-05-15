import {
  IconNetwork,
  IconRefresh,
  IconRoute,
  IconWorld,
} from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../../shared/ConfigSection.js";
import { SettingsSkeleton } from "../../shared/SettingsSkeleton.js";
import type { PulseStatus } from "../../shared/StatusPulse.js";
import type { HostNetworkPayload } from "../../../../hooks/infrastructure/useHostNetwork.js";
import classes from "./sshSections.module.css";

interface HostNetworkSectionProps {
  data: HostNetworkPayload | null;
  loading: boolean;
  error: string | null;
  refreshing: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onRefresh: () => void;
}

function aggregateStatus(data: HostNetworkPayload | null): PulseStatus {
  if (!data) return "unknown";
  const anyUp = data.interfaces.some((i) => i.state === "UP");
  if (anyUp && data.gateway) return "connected";
  if (anyUp) return "active"; // up but no default route — partial
  return "offline";
}

/**
 * Host Network — read-only view of the local box's network posture: default
 * gateway, DNS resolvers, and one labeled line per non-loopback interface,
 * all rendered as a single dense info card inside the section body. There
 * are no inner tree rows / chevrons because nothing here is independently
 * expandable; the section header's collapse already owns that affordance.
 * Down interfaces fade via the shared `[data-unreachable]` rule.
 */
export function HostNetworkSection({
  data,
  loading,
  error,
  refreshing,
  collapsed,
  onToggleCollapse,
  onRefresh,
}: HostNetworkSectionProps) {
  const status = aggregateStatus(data);
  const hasAnyContent =
    !!data
    && (data.interfaces.length > 0 || !!data.gateway || data.dns.length > 0);

  return (
    <ConfigSection
      icon={<IconNetwork size={12} />}
      title="Host Network"
      subtitle={data?.hostname ?? undefined}
      status={status}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      headerActions={
        <button
          type="button"
          className={classes.iconBtn}
          onClick={onRefresh}
          aria-label="Refresh host network info"
          title="Refresh host network info"
        >
          <IconRefresh
            size={12}
            className={refreshing ? classes.spin : undefined}
          />
        </button>
      }
    >
      {error ? (
        <div className={classes.empty}>Failed to load: {error}</div>
      ) : loading && !data ? (
        <SettingsSkeleton noPadding rows={2} label="Reading interfaces" />
      ) : !hasAnyContent ? (
        <div className={classes.empty}>No network info available</div>
      ) : (
        // Wrap the card in the canonical `serviceList` + `treeRow` shells so
        // the section's trunk + branch stub still paint — the card is a
        // single visual unit but the tree geometry (├── / └──) anchors it
        // to the section header just like any other section's first row.
        <div className={configSectionClasses.serviceList}>
        <div className={configSectionClasses.treeRow}>
        <div className={classes.infoCard}>
          {data!.gateway && (
            <div className={classes.infoRow}>
              <span className={classes.infoLabel}>
                <IconRoute size={11} stroke={1.6} />
                Gateway
              </span>
              <span className={classes.infoValue}>
                <span className={classes.valuePrimary}>{data!.gateway.ip}</span>
                <span className={classes.valueDim}>via {data!.gateway.iface}</span>
              </span>
            </div>
          )}

          {data!.dns.length > 0 && (
            <div className={classes.infoRow}>
              <span className={classes.infoLabel}>
                <IconWorld size={11} stroke={1.6} />
                DNS
              </span>
              <span className={classes.infoValue}>
                {data!.dns.map((ip, i) => (
                  <span
                    key={`${ip}-${i}`}
                    className={classes.valuePrimary}
                    title={i === 0 ? "Primary resolver" : `Resolver #${i + 1}`}
                  >
                    {ip}
                  </span>
                ))}
              </span>
            </div>
          )}

          {data!.interfaces.length > 0 && (
            <div className={classes.infoRow}>
              <span className={classes.infoLabel}>
                <IconNetwork size={11} stroke={1.6} />
                {data!.interfaces.length === 1 ? "Interface" : "Interfaces"}
              </span>
              <span className={classes.infoValue}>
                {data!.interfaces.map((iface) => (
                  <span
                    key={iface.name}
                    className={classes.ifaceLine}
                    data-unreachable={iface.state === "DOWN" || undefined}
                    title={
                      iface.cidr
                        ? `${iface.name} · ${iface.cidr} · ${iface.state}`
                        : `${iface.name} · ${iface.state}`
                    }
                  >
                    <span className={classes.ifaceName}>{iface.name}</span>
                    {iface.cidr && (
                      <span className={classes.valuePrimary}>{iface.cidr}</span>
                    )}
                    <span
                      className={classes.ifaceState}
                      data-state={iface.state.toLowerCase()}
                    >
                      {iface.state}
                    </span>
                  </span>
                ))}
              </span>
            </div>
          )}
        </div>
        </div>
        </div>
      )}
    </ConfigSection>
  );
}
