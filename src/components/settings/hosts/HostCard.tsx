import { IconRefresh, IconServer, IconTrash } from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../shared/ConfigSection.js";
import { TreeServiceRow } from "../shared/TreeServiceRow.js";
import { useCapabilityRegistry } from "../../../hooks/onboarding/useCapabilityRegistry.js";
import type { PulseStatus } from "../shared/StatusPulse.js";
import type { Host } from "../../../types/capabilities.js";
import type { ServiceHealth } from "../../../hooks/hosts/useHostHealth.js";
import classes from "./HostCard.module.css";

interface HostCardProps {
  host: Host;
  health: ServiceHealth[];
  collapsed: boolean;
  onToggleCollapse: () => void;
  onDelete: () => void | Promise<void>;
  onRefresh: () => void | Promise<void>;
  refreshing?: boolean;
}

function aggregateStatus(host: Host, health: ServiceHealth[]): PulseStatus {
  if (host.services.length === 0) return "unknown";
  const okCount = host.services.filter(
    (s) => health.find((h) => h.providerId === s.providerId)?.ok,
  ).length;
  if (okCount === host.services.length) return "connected";
  if (okCount === 0) return "offline";
  return "active"; // mixed
}

export function HostCard({
  host,
  health,
  collapsed,
  onToggleCollapse,
  onDelete,
  onRefresh,
  refreshing = false,
}: HostCardProps) {
  const status = aggregateStatus(host, health);
  const onlineCount = host.services.filter(
    (s) => health.find((h) => h.providerId === s.providerId)?.ok,
  ).length;
  const subtitle = `${host.hostname} · ${host.services.length} services · ${onlineCount} online`;
  const { providerMeta } = useCapabilityRegistry();

  return (
    <ConfigSection
      icon={<IconServer size={12} />}
      title={host.label}
      subtitle={subtitle}
      status={status}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      headerActions={
        <>
          <button
            type="button"
            className={classes.iconBtn}
            onClick={() => {
              void onRefresh();
            }}
            aria-label={`Re-probe services on ${host.label}`}
            title={`Re-probe services on ${host.label}`}
          >
            <IconRefresh
              size={12}
              className={refreshing ? classes.spin : undefined}
            />
          </button>
          <button
            type="button"
            className={`${classes.iconBtn} ${classes.iconBtnDanger}`}
            onClick={() => {
              void onDelete();
            }}
            aria-label={`Delete host ${host.label}`}
            title={`Delete host ${host.label}`}
          >
            <IconTrash size={12} />
          </button>
        </>
      }
    >
      <div className={configSectionClasses.serviceList}>
        {host.services.map((service) => {
          const h = health.find((x) => x.providerId === service.providerId);
          const servicePulse: PulseStatus = h?.ok
            ? "connected"
            : h
            ? "offline"
            : "unknown";
          const latencyMs = service.lastProbe?.latencyMs;
          const chips: Array<{ key: string; text: string; title?: string }> = [
            { key: "port", text: `:${service.port}` },
          ];
          if (typeof latencyMs === "number" && latencyMs > 0) {
            chips.push({
              key: "latency",
              text: `${latencyMs}ms`,
              title: "Last probe latency",
            });
          }
          if (!service.enabled) {
            chips.push({
              key: "disabled",
              text: "disabled",
              title: "Service disabled — not probed",
            });
          }
          const pmeta = providerMeta(service.providerId);
          const ProviderIcon = pmeta.icon;
          return (
            <div
              key={`${service.providerId}-${service.port}`}
              className={configSectionClasses.treeRow}
            >
              <TreeServiceRow
                icon={<ProviderIcon size={12} />}
                statusPulse={servicePulse}
                label={pmeta.label}
                metaChips={chips}
              />
            </div>
          );
        })}
      </div>
    </ConfigSection>
  );
}
