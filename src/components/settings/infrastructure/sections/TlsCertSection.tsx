import { useCallback, useMemo, useState } from "react";
import {
  IconCertificate,
  IconCopy,
  IconRefresh,
  IconWorld,
  IconShield,
  IconKey,
} from "@tabler/icons-react";
import { Button } from "@bonobo/ui";
import {
  ConfigSection,
  configSectionClasses,
} from "../../shared/ConfigSection.js";
import { SettingsSkeleton } from "../../shared/SettingsSkeleton.js";
import { TreeServiceRow } from "../../shared/TreeServiceRow.js";
import type { PulseStatus } from "../../shared/StatusPulse.js";
import type { TlsStatusPayload } from "../../../../hooks/infrastructure/useTlsStatus.js";
import classes from "./sshSections.module.css";

interface TlsCertSectionProps {
  data: TlsStatusPayload | null;
  loading: boolean;
  error: string | null;
  refreshing: boolean;
  busy: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onRefresh: () => void;
  onProvision: (opts?: { rotate?: boolean }) => Promise<void>;
}

/**
 * TLS Cert — view + manage the self-provisioned cert at
 * ~/.bonobo-terminal/tls/{cert,key}.pem. Surfaces fingerprint, SAN list,
 * expiry, and the running scheme; offers a Provision/Rotate action that
 * regenerates the cert without leaving the app.
 *
 * Pulse semantics:
 *   - active        → cert provisioned AND backend is serving HTTPS now
 *   - connected     → cert provisioned but backend is HTTP (restart pending)
 *   - active-offline→ provisioned but SAN drift (LAN IPs changed)
 *   - offline       → no cert / expired
 *   - error         → load failure
 */
function aggregateStatus(data: TlsStatusPayload | null, hasError: boolean): PulseStatus {
  if (hasError) return "error";
  if (!data) return "unknown";
  if (!data.provisioned) return "offline";
  if (data.daysRemaining !== null && data.daysRemaining < 0) return "offline";
  if (data.sansDrift) return "active-offline";
  if (data.serverHttps) return "active";
  return "connected";
}

function pageScheme(): "https" | "http" {
  if (typeof window === "undefined") return "http";
  return window.location.protocol === "https:" ? "https" : "http";
}

export function TlsCertSection({
  data,
  loading,
  error,
  refreshing,
  busy,
  collapsed,
  onToggleCollapse,
  onRefresh,
  onProvision,
}: TlsCertSectionProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyFingerprint = useCallback(async () => {
    if (!data?.fingerprint) return;
    try {
      await navigator.clipboard.writeText(data.fingerprint);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard rejected — leave the chip alone, user can still drag-select */
    }
  }, [data?.fingerprint]);

  const subtitle = useMemo(() => {
    if (!data) return undefined;
    if (!data.provisioned) return "not provisioned";
    if (data.daysRemaining === null) return undefined;
    if (data.daysRemaining < 0) return "expired";
    if (data.serverHttps) return `serving HTTPS · expires ${data.daysRemaining}d`;
    return `cert ready · expires ${data.daysRemaining}d`;
  }, [data]);

  const provisionLabel = data?.provisioned ? "Rotate cert" : "Provision cert";
  const scheme = pageScheme();
  const sansToShow = data?.sans ?? data?.liveSans ?? null;

  return (
    <ConfigSection
      icon={<IconCertificate size={12} />}
      title="TLS Cert"
      subtitle={subtitle}
      status={aggregateStatus(data, !!error)}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      headerActions={
        <button
          type="button"
          className={classes.iconBtn}
          onClick={onRefresh}
          aria-label="Refresh TLS status"
          title="Refresh TLS status"
        >
          <IconRefresh size={12} className={refreshing ? classes.spin : undefined} />
        </button>
      }
    >
      {error ? (
        <div className={classes.empty}>Failed to load: {error}</div>
      ) : loading && !data ? (
        <SettingsSkeleton noPadding rows={3} label="Reading cert" />
      ) : !data ? (
        <div className={classes.empty}>No TLS info available</div>
      ) : (
        <div className={configSectionClasses.serviceList}>
          <div className={configSectionClasses.treeRow}>
            <TreeServiceRow
              icon={<IconShield size={12} />}
              label="Status"
              metaChips={[
                {
                  key: "scheme",
                  text: `page: ${scheme}`,
                  tone: scheme === "https" ? undefined : "dimmed",
                  title: "Current page protocol",
                },
                {
                  key: "srv",
                  text: data.serverHttps ? "server: https" : "server: http",
                  tone: data.serverHttps ? undefined : "dimmed",
                  title: "Backend listener protocol",
                },
                ...(data.sansDrift
                  ? [{
                      key: "drift",
                      text: "SAN drift",
                      title: "Cert's SAN list doesn't match current LAN IPs — rotate to refresh",
                    }]
                  : []),
              ]}
            >
              <dl className={classes.detailGrid}>
                <dt>State</dt>
                <dd>
                  {data.provisioned
                    ? data.daysRemaining !== null && data.daysRemaining < 0
                      ? "expired"
                      : "provisioned"
                    : "missing"}
                </dd>
                {data.notBefore && (
                  <>
                    <dt>Not before</dt>
                    <dd>{new Date(data.notBefore).toLocaleString()}</dd>
                  </>
                )}
                {data.notAfter && (
                  <>
                    <dt>Not after</dt>
                    <dd>{new Date(data.notAfter).toLocaleString()}</dd>
                  </>
                )}
                <dt>Cert path</dt>
                <dd>{data.certPath}</dd>
                <dt>Key path</dt>
                <dd>{data.keyPath}</dd>
              </dl>
            </TreeServiceRow>
          </div>

          {data.fingerprint && (
            <div className={configSectionClasses.treeRow}>
              <TreeServiceRow
                icon={<IconKey size={12} />}
                label="Fingerprint"
                metaChips={[
                  {
                    key: "fp",
                    text: copied ? "copied" : "SHA-256",
                    tone: copied ? undefined : "dimmed",
                    title: "Click the copy button to copy the full hex",
                  },
                ]}
                trailingActions={
                  <button
                    type="button"
                    className={classes.iconBtn}
                    onClick={() => { void handleCopyFingerprint(); }}
                    aria-label="Copy fingerprint"
                    title="Copy SHA-256 fingerprint"
                  >
                    <IconCopy size={11} />
                  </button>
                }
              >
                <dl className={classes.detailGrid}>
                  <dt>SHA-256</dt>
                  <dd style={{ fontSize: "9px", lineHeight: 1.4 }}>{data.fingerprint}</dd>
                </dl>
              </TreeServiceRow>
            </div>
          )}

          {sansToShow && (sansToShow.dns.length > 0 || sansToShow.ip.length > 0) && (
            <div className={configSectionClasses.treeRow}>
              <TreeServiceRow
                icon={<IconWorld size={12} />}
                label="Reachable as"
                metaChips={[
                  ...sansToShow.dns.map((d, i) => ({ key: `dns-${i}`, text: d })),
                  ...sansToShow.ip.map((ip, i) => ({
                    key: `ip-${i}`,
                    text: ip,
                    tone: "dimmed" as const,
                  })),
                ]}
              >
                <dl className={classes.detailGrid}>
                  <dt>DNS SANs</dt>
                  <dd>{sansToShow.dns.join(", ") || "<none>"}</dd>
                  <dt>IP SANs</dt>
                  <dd>{sansToShow.ip.join(", ") || "<none>"}</dd>
                  {data.sansDrift && (
                    <>
                      <dt>Live IPs</dt>
                      <dd>{data.liveSans.ip.join(", ")}</dd>
                    </>
                  )}
                </dl>
              </TreeServiceRow>
            </div>
          )}

          <div style={{ display: "flex", gap: 8, padding: "8px 12px 4px" }}>
            <Button
              size="xs"
              onClick={() => { void onProvision({ rotate: data.provisioned }); }}
              loading={busy}
              disabled={busy}
            >
              {provisionLabel}
            </Button>
          </div>
        </div>
      )}
    </ConfigSection>
  );
}
